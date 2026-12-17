//! speak.py ရဲ့ port: clean -> numbers -> sentences -> Burmese FST + English G2P -> VITS ONNX

pub mod english;
pub mod frontend;
pub mod fst;
pub mod numnorm;
pub mod textnorm;

use std::path::{Path, PathBuf};

use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;

pub use frontend::{Frontend, Plan};

pub type Result<T> = std::result::Result<T, String>;

const LANGUAGE_BURMESE: i64 = 6;
const SENTENCE_PAUSE: f32 = 0.14;

pub struct Paths {
    /// burmese_real_id_map_v5.json, G2P.fst, ipa_phoneme.syms, en_g2p_checkpoint20.npz
    pub dir: PathBuf,
    /// ONNX model (ဘေးမှာ `<model>.json` ရှိရမယ်)
    pub model: PathBuf,
    pub cmudict: PathBuf,
}

impl Paths {
    /// ဖိုင်အားလုံး folder တစ်ခုထဲမှာ ရှိတဲ့ပုံစံ (app bundle)
    pub fn flat(dir: &Path, model_name: &str) -> Self {
        Self {
            dir: dir.to_path_buf(),
            model: dir.join(model_name),
            cmudict: dir.join("cmudict.dict"),
        }
    }
}

#[derive(Clone, Copy)]
pub struct Scales {
    pub noise: f32,
    /// 1.0 ထက်ကြီးရင် ပိုနှေး
    pub length: f32,
    pub noise_w: f32,
}

pub struct Synthesis {
    /// mono float32, peak 0.95
    pub samples: Vec<f32>,
    pub sample_rate: u32,
    /// အသံမထုတ်နိုင်ခဲ့တဲ့ စာပိုင်းများ
    pub skipped: Vec<String>,
}

pub struct Tts {
    session: Session,
    pub frontend: Frontend,
    pub scales: Scales,
    sample_rate: u32,
}

impl Tts {
    /// `strict` = false: Python မူရင်း အသံမထွက်/crash ဖြစ်တဲ့ နေရာတွေကိုပဲ ကယ်ဆယ်တယ် (frontend.rs)
    pub fn load(paths: &Paths, strict: bool) -> Result<Self> {
        let frontend = Frontend::load(paths, strict)?;
        let config = frontend::read_json(&frontend::config_path(&paths.model))?;
        let sample_rate = config["audio"]["sample_rate"]
            .as_u64()
            .ok_or("config မှာ audio.sample_rate မရှိပါ")? as u32;
        let setting = |key: &str, default: f32| {
            config["inference"][key]
                .as_f64()
                .map_or(default, |v| v as f32)
        };
        let scales = Scales {
            noise: setting("noise_scale", 0.667),
            length: setting("length_scale", 1.0),
            noise_w: setting("noise_w", 0.8),
        };
        let intra_threads = std::thread::available_parallelism()
            .map_or(2, |n| (n.get() / 2).clamp(2, 4));
        let session = Session::builder()
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_intra_threads(intra_threads)
            .map_err(|e| e.to_string())?
            .with_inter_threads(1)
            .map_err(|e| e.to_string())?
            .commit_from_file(&paths.model)
            .map_err(|e| format!("model load မရပါ {}: {e}", paths.model.display()))?;
        Ok(Self {
            session,
            frontend,
            scales,
            sample_rate,
        })
    }

    fn run(&mut self, ids: &[i64]) -> Result<Vec<f32>> {
        let n = ids.len();
        let err = |e: ort::Error| e.to_string();
        let input = Tensor::from_array(([1, n], ids.to_vec())).map_err(err)?;
        let lengths = Tensor::from_array(([1usize], vec![n as i64])).map_err(err)?;
        let s = self.scales;
        let scales =
            Tensor::from_array(([3usize], vec![s.noise, s.length, s.noise_w])).map_err(err)?;
        let lid = Tensor::from_array(([1usize], vec![LANGUAGE_BURMESE])).map_err(err)?;
        // training မှာ lid 6 က prosody zero
        let prosody = Tensor::from_array(([1, n, 3], vec![0i64; n * 3])).map_err(err)?;
        let outputs = self
            .session
            .run(ort::inputs![
                "input" => input,
                "input_lengths" => lengths,
                "scales" => scales,
                "lid" => lid,
                "prosody_features" => prosody,
            ])
            .map_err(|e| format!("inference error: {e}"))?;
        let output = outputs.get("output").ok_or("model မှာ 'output' မရှိပါ")?;
        let (_, data) = output.try_extract_tensor::<f32>().map_err(err)?;
        Ok(data.to_vec())
    }

    pub fn synthesize(&mut self, text: &str) -> Result<Synthesis> {
        self.synthesize_cancellable(text, || false)?
            .ok_or_else(|| "TTS synthesis cancelled".to_string())
    }

    pub fn synthesize_cancellable(
        &mut self,
        text: &str,
        is_cancelled: impl Fn() -> bool,
    ) -> Result<Option<Synthesis>> {
        if is_cancelled() {
            return Ok(None);
        }
        let plan = self.frontend.plan(text)?;
        let pause = (self.sample_rate as f32 * SENTENCE_PAUSE) as usize;
        let mut samples = Vec::new();
        for sentence in &plan.sentences {
            for ids in sentence {
                if is_cancelled() {
                    return Ok(None);
                }
                samples.extend(self.run(ids)?);
            }
            if !sentence.is_empty() {
                samples.resize(samples.len() + pause, 0.0);
            }
        }
        normalize_peak(&mut samples);
        Ok(Some(Synthesis {
            samples,
            sample_rate: self.sample_rate,
            skipped: plan.skipped,
        }))
    }
}

/// np.nan_to_num(y) / max(0.01, abs(y).max()) * 0.95
fn normalize_peak(samples: &mut [f32]) {
    for v in samples.iter_mut() {
        *v = if v.is_nan() {
            0.0
        } else {
            v.clamp(f32::MIN, f32::MAX)
        };
    }
    let peak = samples.iter().fold(0.0f32, |m, v| m.max(v.abs())).max(0.01);
    samples.iter_mut().for_each(|v| *v = *v / peak * 0.95);
}

/// 16-bit mono WAV (tts.write_wav)
pub fn write_wav(path: &Path, samples: &[f32], sample_rate: u32) -> Result<()> {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let err = |e: hound::Error| e.to_string();
    let mut writer = hound::WavWriter::create(path, spec).map_err(err)?;
    for &v in samples {
        writer
            .write_sample((v.clamp(-1.0, 1.0) * 32767.0) as i16)
            .map_err(err)?;
    }
    writer.finalize().map_err(err)
}
