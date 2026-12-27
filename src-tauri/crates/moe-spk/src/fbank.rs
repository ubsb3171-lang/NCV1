use rustfft::{num_complex::Complex32, FftPlanner};

pub const MODEL_A_SHA256: &str = "e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25";
pub const FAMILY_3D_SPEAKER_CAMPPLUS: &str = "3dspeaker-campplus";
pub const FAMILY_WESPEAKER_CAMPPLUS: &str = "wespeaker-campplus";

const UNVERIFIED_PARAMETERS: &[&str] = &[
    "frame_length_ms",
    "frame_shift_ms",
    "dither",
    "snip_edges",
    "window_type",
    "remove_dc_offset",
    "preemphasis",
    "low_freq",
    "high_freq",
    "num_mel_bins",
];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FbankConfig {
    pub sample_rate: usize,
    pub frame_length_ms: f32,
    pub frame_shift_ms: f32,
    pub dither: f32,
    pub snip_edges: bool,
    pub window_type: WindowType,
    pub remove_dc_offset: bool,
    pub preemphasis: f32,
    pub low_freq: f32,
    pub high_freq: f32,
    pub num_mel_bins: usize,
    pub unverified_parameters: &'static [&'static str],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WindowType {
    Povey,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ModelContract {
    pub sample_rate: usize,
    pub normalize_samples: bool,
    pub feature_normalize_type: String,
    pub output_dim: usize,
}

#[derive(Clone, Copy)]
struct ModelFbankProfile {
    sha256: &'static str,
    config: FbankConfig,
}

const SHERPA_DEFAULTS: FbankConfig = FbankConfig {
    sample_rate: 16_000,
    frame_length_ms: 25.0,
    frame_shift_ms: 10.0,
    dither: 0.0,
    snip_edges: false,
    window_type: WindowType::Povey,
    remove_dc_offset: true,
    preemphasis: 0.97,
    low_freq: 20.0,
    high_freq: -400.0,
    num_mel_bins: 80,
    unverified_parameters: UNVERIFIED_PARAMETERS,
};

// Source: sherpa-onnx at e08581f0079f56b6579d33e36ee4bc92c78fce8f,
// sherpa-onnx/csrc/features.h and speaker-embedding-extractor-general-impl.h.
// The extractor sets sample rate and waveform normalization from ONNX metadata;
// all other fbank options below are the sherpa FeatureExtractorConfig defaults.
// Those settings are not specified in the Model A card, so remain UNVERIFIED.
const MODEL_PROFILES: &[ModelFbankProfile] = &[ModelFbankProfile {
    sha256: MODEL_A_SHA256,
    config: SHERPA_DEFAULTS,
}];

// Explicit family entries are required for an unknown SHA in development.
const FAMILY_PROFILES: &[(&str, FbankConfig)] = &[
    (FAMILY_3D_SPEAKER_CAMPPLUS, SHERPA_DEFAULTS),
    (FAMILY_WESPEAKER_CAMPPLUS, SHERPA_DEFAULTS),
];

#[derive(Clone, Debug, PartialEq)]
pub struct FbankFeatures {
    pub frames: usize,
    pub bins: usize,
    pub data: Vec<f32>,
}

pub fn resolve_config(
    sha256: &str,
    selected_family: Option<&str>,
    release_build: bool,
) -> Result<FbankConfig, String> {
    if let Some(profile) = MODEL_PROFILES
        .iter()
        .find(|profile| profile.sha256 == sha256)
    {
        return Ok(profile.config);
    }
    if release_build {
        return Err(format!("unrecognized speaker model SHA-256: {sha256}"));
    }
    let family = selected_family.ok_or_else(|| {
        format!("unknown model SHA-256 {sha256}; select an explicit family in selected_model.txt")
    })?;
    FAMILY_PROFILES
        .iter()
        .find_map(|(known_family, config)| (*known_family == family).then_some(*config))
        .ok_or_else(|| format!("unsupported speaker model family: {family}"))
}

pub fn parse_selected_family(contents: &str) -> Result<Option<String>, String> {
    let mut selected = None;
    for (line_index, line) in contents.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some(value) = line.strip_prefix("family=") else {
            if line.ends_with(".onnx") {
                continue;
            }
            return Err(format!(
                "selected_model.txt line {} must be a model filename or family=<name>",
                line_index + 1
            ));
        };
        let value = value.trim();
        if value.is_empty() || selected.replace(value.to_owned()).is_some() {
            return Err(
                "selected_model.txt must contain at most one non-empty family entry".into(),
            );
        }
    }
    Ok(selected)
}

pub fn parse_model_contract(
    sample_rate: Option<&str>,
    normalize_samples: Option<&str>,
    feature_normalize_type: Option<&str>,
    output_dim: Option<&str>,
) -> Result<ModelContract, String> {
    let sample_rate = required_metadata(sample_rate, "sample_rate")?
        .parse::<usize>()
        .map_err(|_| {
            "speaker model metadata 'sample_rate' must be a positive integer".to_owned()
        })?;
    if sample_rate == 0 {
        return Err("speaker model metadata 'sample_rate' must be a positive integer".into());
    }
    let normalize_samples = match required_metadata(normalize_samples, "normalize_samples")?
        .to_ascii_lowercase()
        .as_str()
    {
        "1" | "true" => true,
        "0" | "false" => false,
        _ => {
            return Err(
                "speaker model metadata 'normalize_samples' must be 0, 1, false, or true".into(),
            )
        }
    };
    let feature_normalize_type = feature_normalize_type.map(str::trim).ok_or_else(|| {
        "speaker model metadata is missing required key 'feature_normalize_type'".to_owned()
    })?;
    if !feature_normalize_type.is_empty() && feature_normalize_type != "global-mean" {
        return Err(format!(
            "unsupported speaker model feature_normalize_type '{feature_normalize_type}'"
        ));
    }
    let output_dim = required_metadata(output_dim, "output_dim")?
        .parse::<usize>()
        .map_err(|_| "speaker model metadata 'output_dim' must be a positive integer".to_owned())?;
    if output_dim == 0 {
        return Err("speaker model metadata 'output_dim' must be a positive integer".into());
    }
    Ok(ModelContract {
        sample_rate,
        normalize_samples,
        feature_normalize_type: feature_normalize_type.to_owned(),
        output_dim,
    })
}

fn required_metadata<'a>(value: Option<&'a str>, key: &str) -> Result<&'a str, String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("speaker model metadata is missing required key '{key}'"))
}

pub fn compute(
    samples: &[f32],
    config: FbankConfig,
    normalize_samples: bool,
    feature_normalize_type: &str,
) -> Result<FbankFeatures, String> {
    if samples.is_empty() {
        return Err("fbank input is empty".into());
    }
    if samples.iter().any(|sample| !sample.is_finite()) {
        return Err("fbank input contains a non-finite sample".into());
    }
    if config.sample_rate == 0 || config.num_mel_bins == 0 {
        return Err("fbank configuration has an invalid sample rate or mel-bin count".into());
    }
    if config.dither != 0.0 {
        return Err("speaker fbank inference requires dither to be disabled".into());
    }
    let frame_length =
        (config.sample_rate as f32 * config.frame_length_ms / 1000.0).round() as usize;
    let frame_shift = (config.sample_rate as f32 * config.frame_shift_ms / 1000.0).round() as usize;
    if frame_length < 2 || frame_shift == 0 {
        return Err("fbank frame length and shift must be positive".into());
    }
    let fft_size = frame_length.next_power_of_two();
    let num_frames = if config.snip_edges {
        if samples.len() < frame_length {
            return Err("fbank input is shorter than one snipped frame".into());
        }
        1 + (samples.len() - frame_length) / frame_shift
    } else {
        (samples.len() + frame_shift / 2) / frame_shift
    };
    if num_frames == 0 {
        return Err("fbank input did not produce any frames".into());
    }

    let window = make_window(config.window_type, frame_length);
    let filters = mel_filters(&config, fft_size)?;
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(fft_size);
    let mut spectrum = vec![Complex32::default(); fft_size];
    let mut features = Vec::with_capacity(num_frames * config.num_mel_bins);
    let mut frame = vec![0.0f32; frame_length];

    for frame_index in 0..num_frames {
        let first_sample = if config.snip_edges {
            (frame_index * frame_shift) as isize
        } else {
            frame_index as isize * frame_shift as isize + (frame_shift / 2) as isize
                - (frame_length / 2) as isize
        };
        for (index, value) in frame.iter_mut().enumerate() {
            let source_index = first_sample + index as isize;
            let mut sample = if config.snip_edges {
                samples[source_index as usize]
            } else {
                samples[reflect_index(source_index, samples.len())]
            };
            if !normalize_samples {
                sample *= 32768.0;
            }
            *value = sample;
        }
        if config.remove_dc_offset {
            let mean = frame.iter().sum::<f32>() / frame_length as f32;
            frame.iter_mut().for_each(|sample| *sample -= mean);
        }
        if config.preemphasis != 0.0 {
            for index in (1..frame_length).rev() {
                frame[index] -= config.preemphasis * frame[index - 1];
            }
            frame[0] -= config.preemphasis * frame[0];
        }

        spectrum.fill(Complex32::default());
        for index in 0..frame_length {
            spectrum[index].re = frame[index] * window[index];
        }
        fft.process(&mut spectrum);
        let power: Vec<f32> = spectrum[..=fft_size / 2]
            .iter()
            .map(|value| value.norm_sqr())
            .collect();
        for filter in &filters {
            let energy = filter
                .iter()
                .zip(&power)
                .map(|(weight, bin_power)| weight * bin_power)
                .sum::<f32>();
            features.push(energy.max(f32::EPSILON).ln());
        }
    }

    match feature_normalize_type {
        "" => {}
        "global-mean" => subtract_global_mean(&mut features, num_frames, config.num_mel_bins),
        other => return Err(format!("unsupported feature normalization '{other}'")),
    }
    Ok(FbankFeatures {
        frames: num_frames,
        bins: config.num_mel_bins,
        data: features,
    })
}

fn make_window(window_type: WindowType, length: usize) -> Vec<f32> {
    match window_type {
        WindowType::Povey => (0..length)
            .map(|index| {
                let hann = 0.5
                    - 0.5 * (2.0 * std::f32::consts::PI * index as f32 / (length - 1) as f32).cos();
                hann.powf(0.85)
            })
            .collect(),
    }
}

fn mel_filters(config: &FbankConfig, fft_size: usize) -> Result<Vec<Vec<f32>>, String> {
    let nyquist = config.sample_rate as f32 / 2.0;
    let low_hz = config.low_freq.max(0.0);
    let high_hz = if config.high_freq <= 0.0 {
        nyquist + config.high_freq
    } else {
        config.high_freq
    };
    if low_hz >= high_hz || high_hz > nyquist {
        return Err("fbank mel frequency limits are invalid".into());
    }
    let low_mel = hz_to_mel(low_hz);
    let high_mel = hz_to_mel(high_hz);
    let mel_points: Vec<f32> = (0..config.num_mel_bins + 2)
        .map(|index| {
            low_mel + (high_mel - low_mel) * index as f32 / (config.num_mel_bins + 1) as f32
        })
        .collect();
    Ok((0..config.num_mel_bins)
        .map(|bin| {
            (0..=fft_size / 2)
                .map(|fft_bin| {
                    let mel =
                        hz_to_mel(fft_bin as f32 * config.sample_rate as f32 / fft_size as f32);
                    let left = mel_points[bin];
                    let center = mel_points[bin + 1];
                    let right = mel_points[bin + 2];
                    if mel < left || mel > right {
                        0.0
                    } else if mel <= center {
                        (mel - left) / (center - left)
                    } else {
                        (right - mel) / (right - center)
                    }
                })
                .collect()
        })
        .collect())
}

fn hz_to_mel(hz: f32) -> f32 {
    1127.0 * (1.0 + hz / 700.0).ln()
}

fn reflect_index(mut index: isize, length: usize) -> usize {
    let length = length as isize;
    while index < 0 || index >= length {
        if index < 0 {
            index = -index - 1;
        } else {
            index = 2 * length - index - 1;
        }
    }
    index as usize
}

fn subtract_global_mean(data: &mut [f32], frames: usize, bins: usize) {
    for bin in 0..bins {
        let mean = (0..frames)
            .map(|frame| data[frame * bins + bin])
            .sum::<f32>()
            / frames as f32;
        for frame in 0..frames {
            data[frame * bins + bin] -= mean;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signal(seconds: usize) -> Vec<f32> {
        (0..seconds * 16_000)
            .map(|index| {
                let time = index as f32 / 16_000.0;
                (2.0 * std::f32::consts::PI * 180.0 * time).sin() * 0.2
            })
            .collect()
    }

    #[test]
    fn uses_unvalidated_sherpa_profile_for_model_a_sha() {
        let config = resolve_config(MODEL_A_SHA256, None, true).unwrap();
        assert_eq!(config.sample_rate, 16_000);
        assert_eq!(config.num_mel_bins, 80);
        assert!(config.unverified_parameters.contains(&"snip_edges"));
    }

    #[test]
    fn unknown_sha_requires_an_explicit_development_family() {
        assert!(resolve_config("unknown", None, false).is_err());
        assert!(resolve_config("unknown", Some(FAMILY_3D_SPEAKER_CAMPPLUS), false).is_ok());
        assert!(resolve_config("unknown", Some(FAMILY_3D_SPEAKER_CAMPPLUS), true).is_err());
    }

    #[test]
    fn selected_family_parser_requires_one_explicit_family() {
        assert_eq!(
            parse_selected_family("# Model family\nfamily=3dspeaker-campplus\n").unwrap(),
            Some(FAMILY_3D_SPEAKER_CAMPPLUS.to_owned())
        );
        assert!(parse_selected_family("3dspeaker-campplus\n").is_err());
        assert!(parse_selected_family("family=a\nfamily=b\n").is_err());
    }

    #[test]
    fn model_contract_requires_each_contract_metadata_key() {
        let contract =
            parse_model_contract(Some("16000"), Some("1"), Some("global-mean"), Some("192"))
                .unwrap();
        assert_eq!(contract.sample_rate, 16_000);
        assert!(contract.normalize_samples);
        assert_eq!(contract.feature_normalize_type, "global-mean");
        assert_eq!(contract.output_dim, 192);
        assert!(parse_model_contract(None, Some("1"), Some("global-mean"), Some("192")).is_err());
        assert!(parse_model_contract(Some("16000"), Some("1"), None, Some("192")).is_err());
    }

    #[test]
    fn produces_expected_number_of_untruncated_kaldi_frames() {
        let features = compute(&signal(1), SHERPA_DEFAULTS, true, "global-mean").unwrap();
        assert_eq!(features.frames, 100);
        assert_eq!(features.bins, 80);
        assert_eq!(features.data.len(), features.frames * features.bins);
        assert!(features.data.iter().all(|value| value.is_finite()));
    }

    #[test]
    fn handles_constant_and_invalid_audio_without_panicking() {
        assert!(compute(&[], SHERPA_DEFAULTS, true, "").is_err());
        assert!(compute(&[f32::NAN; 8_000], SHERPA_DEFAULTS, true, "").is_err());
        assert!(compute(&vec![0.0; 8_000], SHERPA_DEFAULTS, true, "").is_ok());
    }
}
