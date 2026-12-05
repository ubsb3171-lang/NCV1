//! wav ဖတ်ခြင်း နဲ့ scipy.signal.resample_poly (Kaiser beta=5) ရဲ့ port

use std::f64::consts::PI;
use std::path::Path;

use crate::Result;

pub const SAMPLE_RATE: u32 = 16_000;

/// wav (PCM 8/16/24/32-bit သို့ float32) -> mono float32, sample rate
pub fn read_wav(path: &Path) -> Result<(Vec<f32>, u32)> {
    let mut reader =
        hound::WavReader::open(path).map_err(|e| format!("{} ဖွင့်မရပါ: {e}", path.display()))?;
    let spec = reader.spec();
    let samples: std::result::Result<Vec<f32>, hound::Error> = match spec.sample_format {
        hound::SampleFormat::Float => reader.samples::<f32>().collect(),
        hound::SampleFormat::Int => {
            let scale = 1.0 / (1u64 << (spec.bits_per_sample - 1)) as f32;
            reader
                .samples::<i32>()
                .map(|s| s.map(|v| v as f32 * scale))
                .collect()
        }
    };
    let samples = samples.map_err(|e| e.to_string())?;
    let channels = spec.channels as usize;
    let mono = if channels > 1 {
        samples
            .chunks_exact(channels)
            .map(|f| f.iter().sum::<f32>() / channels as f32)
            .collect()
    } else {
        samples
    };
    Ok((mono, spec.sample_rate))
}

pub fn to_16k(x: &[f32], sample_rate: u32) -> Result<Vec<f32>> {
    if !(8_000..=384_000).contains(&sample_rate) {
        return Err(format!("sample rate {sample_rate} မထောက်ပံ့ပါ"));
    }
    if sample_rate == SAMPLE_RATE {
        return Ok(x.to_vec());
    }
    let g = gcd(sample_rate as usize, SAMPLE_RATE as usize);
    Ok(resample_poly(
        x,
        SAMPLE_RATE as usize / g,
        sample_rate as usize / g,
    ))
}

fn gcd(a: usize, b: usize) -> usize {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}

/// modified Bessel function I0
fn bessel_i0(x: f64) -> f64 {
    let (mut sum, mut term) = (1.0, 1.0);
    for k in 1..200 {
        term *= (x / (2.0 * k as f64)).powi(2);
        sum += term;
        if term < sum * 1e-17 {
            break;
        }
    }
    sum
}

/// firwin(2*half_len+1, 1/max_rate, window=("kaiser", 5.0))
fn lowpass(half_len: usize, cutoff: f64) -> Vec<f64> {
    let m = half_len as f64;
    let mut h: Vec<f64> = (0..=2 * half_len)
        .map(|n| {
            let t = n as f64 - m;
            let sinc = if t == 0.0 {
                1.0
            } else {
                (PI * cutoff * t).sin() / (PI * cutoff * t)
            };
            let r = t / m;
            let window = bessel_i0(5.0 * (1.0 - r * r).max(0.0).sqrt()) / bessel_i0(5.0);
            cutoff * sinc * window
        })
        .collect();
    let gain: f64 = h.iter().sum();
    h.iter_mut().for_each(|v| *v /= gain);
    h
}

fn resample_poly(x: &[f32], up: usize, down: usize) -> Vec<f32> {
    if x.is_empty() {
        return Vec::new();
    }
    let n_out = (x.len() * up).div_ceil(down);
    let max_rate = up.max(down);
    let half_len = 10 * max_rate;

    let n_pre_pad = down - half_len % down;
    let n_pre_remove = (half_len + n_pre_pad) / down;
    // SciPy လိုပဲ filter နဲ့ တွက်ချက်မှုကို float32 နဲ့ (float64 သုံးရင် feature ကွာ)
    let mut h = vec![0.0f32; n_pre_pad];
    h.extend(
        lowpass(half_len, 1.0 / max_rate as f64)
            .iter()
            .map(|&v| v as f32 * up as f32),
    );
    let output_len = |len_h: usize| ((x.len() - 1) * up + len_h - 1) / down + 1;
    while output_len(h.len()) < n_out + n_pre_remove {
        h.push(0.0);
    }

    // upfirdn: y[k] = sum_j x[j] * h[k*down - j*up]
    (n_pre_remove..n_pre_remove + n_out)
        .map(|k| {
            let t = k * down;
            let first = (t + 1).saturating_sub(h.len()).div_ceil(up);
            let last = (t / up).min(x.len() - 1);
            (first..=last).fold(0.0f32, |sum, j| sum + x[j] * h[t - j * up])
        })
        .collect()
}
