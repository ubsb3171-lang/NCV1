//! moe-vad: Silero VAD (v5/v6) ကို frame-by-frame (streaming) run တဲ့ crate။
//!
//! - 16 kHz mono f32 (-1..1), frame တစ်ခု = 512 samples (32 ms)
//! - model input = [64 samples context ++ 512 samples], recurrent state `[2, 1, 128]`
//!   (အစိုးရ Python wrapper `OnnxWrapper` နဲ့ အတူတူ)
//! - `moe-stt` နဲ့ ort version တူတူ (`=2.0.0-rc.12`) ဖြစ်လို့ dependency မရှုပ်

use std::path::Path;

use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;

pub type Result<T> = std::result::Result<T, String>;

/// 16 kHz မှာ model လက်ခံတဲ့ frame အရှည်
pub const FRAME: usize = 512;
/// frame တစ်ခုရှေ့က ထပ်ထည့်ရတဲ့ context
pub const CONTEXT: usize = 64;
pub const SAMPLE_RATE: i64 = 16_000;
const STATE_LEN: usize = 2 * 128;

pub struct Vad {
    session: Session,
    state: Vec<f32>,
    context: [f32; CONTEXT],
}

impl Vad {
    pub fn load(model: &Path) -> Result<Self> {
        let session = Session::builder()
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_intra_threads(1)
            .map_err(|e| e.to_string())?
            .commit_from_file(model)
            .map_err(|e| format!("VAD model load မရပါ {}: {e}", model.display()))?;
        Ok(Self {
            session,
            state: vec![0.0; STATE_LEN],
            context: [0.0; CONTEXT],
        })
    }

    /// စကားပြောအသစ်/ခေါ်ဆိုမှုအသစ် မတိုင်ခင် ခေါ် (LSTM state နဲ့ context ကို သုတ်)
    pub fn reset(&mut self) {
        self.state.fill(0.0);
        self.context.fill(0.0);
    }

    /// 512-sample frame တစ်ခုအတွက် စကားသံဖြစ်နိုင်ခြေ (0..1)
    pub fn process_frame(&mut self, frame: &[f32]) -> Result<f32> {
        if frame.len() != FRAME {
            return Err(format!("frame က {FRAME} samples ဖြစ်ရမယ် (ရတာ {})", frame.len()));
        }
        let mut input = Vec::with_capacity(CONTEXT + FRAME);
        input.extend_from_slice(&self.context);
        input.extend_from_slice(frame);

        let x = Tensor::from_array(([1usize, CONTEXT + FRAME], input.clone()))
            .map_err(|e| e.to_string())?;
        let state = Tensor::from_array(([2usize, 1usize, 128usize], self.state.clone()))
            .map_err(|e| e.to_string())?;
        let sr = Tensor::from_array(((), vec![SAMPLE_RATE])).map_err(|e| e.to_string())?;

        let outputs = self
            .session
            .run(ort::inputs!["input" => x, "state" => state, "sr" => sr])
            .map_err(|e| format!("VAD inference error: {e}"))?;

        let prob = {
            let (_, data) = outputs
                .get("output")
                .ok_or("model မှာ 'output' မရှိပါ")?
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?;
            *data.first().ok_or("VAD output ဗလာ")?
        };
        {
            let (_, data) = outputs
                .get("stateN")
                .ok_or("model မှာ 'stateN' မရှိပါ")?
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?;
            if data.len() != STATE_LEN {
                return Err(format!("stateN အရှည် မမျှော်လင့်ထားတာ: {}", data.len()));
            }
            self.state.copy_from_slice(data);
        }
        self.context.copy_from_slice(&input[input.len() - CONTEXT..]);
        Ok(prob)
    }

    /// frame အများကြီး (အရှည် 512 ရဲ့ ဆတိုးသာ) ကို အစဉ်လိုက် run
    pub fn process(&mut self, samples: &[f32]) -> Result<Vec<f32>> {
        if samples.is_empty() || samples.len() % FRAME != 0 {
            return Err(format!(
                "samples အရေအတွက်က {FRAME} ရဲ့ ဆတိုးဖြစ်ရမယ် (ရတာ {})",
                samples.len()
            ));
        }
        samples
            .chunks_exact(FRAME)
            .map(|frame| self.process_frame(frame))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn model() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../resources/vad/silero_vad.onnx")
    }

    /// 120 Hz harmonic "voiced-like" signal, amplitude-modulated at 4 Hz.
    /// Reference probabilities come from the official Python OnnxWrapper logic
    /// (64-sample context + carried state) run with onnxruntime 1.29 on the same model.
    fn voiced(len: usize) -> Vec<f32> {
        (0..len)
            .map(|n| {
                let t = n as f64 / 16_000.0;
                let mut x = 0.0;
                for h in 1..=12 {
                    x += (1.0 / h as f64) * (2.0 * std::f64::consts::PI * 120.0 * h as f64 * t).sin();
                }
                (x * 0.25 * (0.55 + 0.45 * (2.0 * std::f64::consts::PI * 4.0 * t).sin())) as f32
            })
            .collect()
    }

    #[test]
    fn matches_python_reference() {
        let mut vad = Vad::load(&model()).expect("model load");
        let probs = vad.process(&voiced(FRAME * 8)).expect("process");
        let expected = [
            0.968_717_8, 0.918_205_2, 0.811_974_5, 0.840_920_1, 0.954_457_7, 0.961_501_7,
            0.958_049_7, 0.951_656_7,
        ];
        assert_eq!(probs.len(), expected.len());
        for (i, (got, want)) in probs.iter().zip(expected).enumerate() {
            assert!((got - want).abs() < 2e-3, "frame {i}: got {got}, want {want}");
        }
    }

    #[test]
    fn silence_is_not_speech() {
        let mut vad = Vad::load(&model()).unwrap();
        for p in vad.process(&vec![0.0; FRAME * 3]).unwrap() {
            assert!(p < 0.1, "silence prob {p}");
        }
    }

    #[test]
    fn reset_restores_initial_state() {
        let mut vad = Vad::load(&model()).unwrap();
        let signal = voiced(FRAME * 4);
        let first = vad.process(&signal).unwrap();
        vad.reset();
        let again = vad.process(&signal).unwrap();
        for (a, b) in first.iter().zip(&again) {
            assert!((a - b).abs() < 1e-6);
        }
    }

    #[test]
    fn rejects_bad_lengths() {
        let mut vad = Vad::load(&model()).unwrap();
        assert!(vad.process(&[0.0; 100]).is_err());
        assert!(vad.process(&[]).is_err());
        assert!(vad.process_frame(&[0.0; 100]).is_err());
    }
}
