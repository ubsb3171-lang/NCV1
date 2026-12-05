//! feat_np.py ရဲ့ port: reflect pad -> Hann -> rFFT power -> mel -> log -> CMVN

use std::path::Path;
use std::sync::Arc;

use rustfft::{num_complex::Complex, Fft, FftPlanner};

use crate::{npy, Result};

pub const N_FFT: usize = 400;
pub const HOP: usize = 160;
pub const N_MELS: usize = 80;
pub const N_BINS: usize = N_FFT / 2 + 1;

pub struct Features {
    /// row-major (frames, N_MELS)
    pub data: Vec<f32>,
    pub frames: usize,
}

pub struct FeatureExtractor {
    /// row-major (N_BINS, N_MELS)
    filterbank: Vec<f32>,
    mean: Vec<f32>,
    std: Vec<f32>,
    window: Vec<f32>,
    fft: Arc<dyn Fft<f64>>,
}

impl FeatureExtractor {
    pub fn load(dir: &Path) -> Result<Self> {
        let read = |name: &str| {
            std::fs::read(dir.join(name))
                .map_err(|e| format!("{} ဖတ်မရပါ: {e}", dir.join(name).display()))
        };
        let (rows, cols, filterbank) = npy::read_f32_2d(&read("mel_fb.npy")?)?;
        if (rows, cols) != (N_BINS, N_MELS) {
            return Err(format!("mel_fb shape ({rows}, {cols}) မကိုက်ပါ"));
        }
        let cmvn: serde_json::Value =
            serde_json::from_slice(&read("cmvn.json")?).map_err(|e| e.to_string())?;
        let vector = |key: &str| -> Result<Vec<f32>> {
            let values: Vec<f32> = cmvn[key]
                .as_array()
                .ok_or_else(|| format!("cmvn.json မှာ '{key}' မရှိပါ"))?
                .iter()
                .filter_map(|v| v.as_f64().map(|x| x as f32))
                .collect();
            if values.len() != N_MELS {
                return Err(format!("cmvn '{key}' က {N_MELS} ခု မဟုတ်ပါ"));
            }
            Ok(values)
        };
        let window = (0..N_FFT)
            .map(|n| {
                (0.5 - 0.5 * (2.0 * std::f64::consts::PI * n as f64 / N_FFT as f64).cos()) as f32
            })
            .collect();
        Ok(Self {
            filterbank,
            mean: vector("mean")?,
            std: vector("std")?,
            window,
            fft: FftPlanner::<f64>::new().plan_fft_forward(N_FFT),
        })
    }

    pub fn logmel(&self, wav: &[f32]) -> Result<Features> {
        if wav.is_empty() {
            return Err("audio ဗလာ ဖြစ်နေပါတယ်".into());
        }
        let pad = N_FFT / 2;
        let padded: Vec<f32> = (0..wav.len() + 2 * pad)
            .map(|k| wav[reflect(k as isize - pad as isize, wav.len())])
            .collect();
        let frames = 1 + (padded.len() - N_FFT) / HOP;

        let mut data = Vec::with_capacity(frames * N_MELS);
        let mut buf = vec![Complex::new(0.0f64, 0.0); N_FFT];
        let mut scratch = vec![Complex::new(0.0f64, 0.0); self.fft.get_inplace_scratch_len()];
        for t in 0..frames {
            let frame = &padded[t * HOP..t * HOP + N_FFT];
            for ((slot, &x), &w) in buf.iter_mut().zip(frame).zip(&self.window) {
                *slot = Complex::new((x * w) as f64, 0.0);
            }
            self.fft.process_with_scratch(&mut buf, &mut scratch);

            let mut mel = [0.0f64; N_MELS];
            for (bin, value) in buf.iter().take(N_BINS).enumerate() {
                let power = value.norm_sqr();
                let weights = &self.filterbank[bin * N_MELS..(bin + 1) * N_MELS];
                for (m, &w) in mel.iter_mut().zip(weights) {
                    *m += power * w as f64;
                }
            }
            for (i, &m) in mel.iter().enumerate() {
                // numpy လိုပဲ float64 နဲ့ တွက်ပြီးမှ float32 ပြောင်း
                let value = m.max(1e-5).ln() - f64::from(self.mean[i]);
                data.push((value / f64::from(self.std[i] + 1e-9)) as f32);
            }
        }
        Ok(Features { data, frames })
    }
}

/// numpy `mode="reflect"` (အစွန်းစာ မထပ်)
fn reflect(i: isize, n: usize) -> usize {
    if n == 1 {
        return 0;
    }
    let period = 2 * (n as isize - 1);
    let j = i.rem_euclid(period);
    (if j >= n as isize { period - j } else { j }) as usize
}
