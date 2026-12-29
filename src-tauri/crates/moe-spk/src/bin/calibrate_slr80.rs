use std::{
    collections::HashMap,
    env, fs,
    path::{Path, PathBuf},
};

use moe_spk::{
    embedder::{model_sha256, selected_model_path, SpeakerEmbedder},
    profiles::{EnrollmentClip, ProfileConfig, ProfileLabel, Profiles, UnknownReason},
};
use serde_json::{json, Value};

const SAMPLE_RATE: usize = 16_000;
const ENROLLMENT_CLIPS: usize = 5;
const TEST_CLIPS_PER_SPEAKER: usize = 8;
const TEST_CLIPS_PER_CALL: usize = 24;
const MODEL_A_SHA256: &str = "e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25";
const DEFAULT_SEED: u64 = 1729;

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let mut args = env::args_os().skip(1);
    let model_arg = args
        .next()
        .or_else(|| env::var_os("MOE_SPK_MODEL"))
        .map(PathBuf::from)
        .ok_or("usage: calibrate_slr80 <model-or-dir> <audio-dir> <output-json> [seed]")?;
    let audio_dir = args
        .next()
        .map(PathBuf::from)
        .ok_or("usage: calibrate_slr80 <model-or-dir> <audio-dir> <output-json> [seed]")?;
    let output = args
        .next()
        .map(PathBuf::from)
        .ok_or("usage: calibrate_slr80 <model-or-dir> <audio-dir> <output-json> [seed]")?;
    let seed = args
        .next()
        .map(|value| {
            value
                .to_string_lossy()
                .parse::<u64>()
                .map_err(|error| format!("invalid seed: {error}"))
        })
        .transpose()?
        .unwrap_or(DEFAULT_SEED);
    if args.next().is_some() {
        return Err(
            "usage: calibrate_slr80 <model-or-dir> <audio-dir> <output-json> [seed]".to_owned(),
        );
    }

    let model_path = resolve_model_path(&model_arg)?;
    let model_hash = model_sha256(&model_path)?;
    if model_hash != MODEL_A_SHA256 {
        return Err(format!(
            "model SHA-256 mismatch: expected {MODEL_A_SHA256}, got {model_hash}"
        ));
    }

    let mut embedder = SpeakerEmbedder::load_with_threads(&model_path, 1)?;
    let speakers = load_speakers(&audio_dir, &mut embedder)?;
    let mut speaker_ids = speakers.keys().cloned().collect::<Vec<_>>();
    speaker_ids.sort();
    if speaker_ids.len() < 6 || speaker_ids.len() % 2 != 0 {
        return Err(format!(
            "need at least six and an even number of SLR80 speakers; got {}",
            speaker_ids.len()
        ));
    }
    let mut rng = XorShift::new(seed);
    rng.shuffle(&mut speaker_ids);
    let split = speaker_ids.len() / 2;
    let train_ids = speaker_ids[..split].to_vec();
    let report_ids = speaker_ids[split..].to_vec();
    let train_calls = make_calls(&speakers, &train_ids, seed ^ 0xA11CE);
    let report_calls = make_calls(&speakers, &report_ids, seed ^ 0xBEEF);

    let configs = threshold_configs();
    let mut passing = Vec::new();
    for config in configs {
        let metrics = evaluate_calls(&train_calls, &speakers, &config);
        if metrics.passes() {
            passing.push(CandidateConfig { config, metrics });
        }
    }
    let passing_count = passing.len();
    let selected = passing.into_iter().max_by(|left, right| {
        left.metrics
            .rank()
            .partial_cmp(&right.metrics.rank())
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let selected_config = selected.as_ref().map(|candidate| candidate.config.clone());
    let train_metrics = selected
        .as_ref()
        .map(|candidate| candidate.metrics.clone())
        .unwrap_or_else(|| evaluate_calls(&train_calls, &speakers, &ProfileConfig::default()));
    let selected_report = selected_config
        .as_ref()
        .map(|config| evaluate_calls(&report_calls, &speakers, config));
    let default_report = evaluate_calls(&report_calls, &speakers, &ProfileConfig::default());
    let mut phantom_config = selected_config
        .as_ref()
        .cloned()
        .unwrap_or_else(|| ProfileConfig::for_model(&model_hash));
    phantom_config.min_owner_voiced_ms = 0;
    phantom_config.min_owner_clips = 1;
    phantom_config.min_pairwise_cosine = 0.01;
    phantom_config.min_original_owner_cosine = 0.01;
    let phantom_owner_report =
        phantom_owner_report(&speakers, &mut embedder, &phantom_config)?;
    let all_pass = selected_report
        .as_ref()
        .is_some_and(|metrics| metrics.passes());
    let keep_defaults = !all_pass;
    let provisional = if all_pass {
        Some("PROVISIONAL (SLR80, female, single session)")
    } else {
        None
    };

    let report = json!({
        "dataset": "OpenSLR SLR80 my_mm_female",
        "model_sha256": model_hash,
        "seed": seed,
        "speaker_count": speaker_ids.len(),
        "train_speaker_ids": train_ids,
        "report_speaker_ids": report_ids,
        "threshold_config_count": threshold_configs().len(),
        "passing_config_count": passing_count,
        "selected_config": selected_config.as_ref().map(config_json),
        "train_metrics": metrics_json(&train_metrics),
        "selected_report_metrics": selected_report.as_ref().map(metrics_json),
        "default_report_metrics": metrics_json(&default_report),
        "phantom_owner_report": phantom_owner_report,
        "all_pass": all_pass,
        "keep_defaults": keep_defaults,
        "commit_ready": all_pass,
        "approval_required": all_pass,
        "provisional_marker": provisional,
        "trade_off": if all_pass {
            Value::Null
        } else {
            json!({
                "reason": if selected.is_none() {
                    "no threshold configuration passed the training half"
                } else {
                    "the selected configuration did not pass the report half"
                },
                "default_values_retained": true
            })
        }
    });
    if let Some(parent) = output.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    }
    fs::write(
        &output,
        format!(
            "{}\n",
            serde_json::to_string_pretty(&report)
                .map_err(|error| format!("could not encode report: {error}"))?
        ),
    )
    .map_err(|error| format!("could not write {}: {error}", output.display()))?;
    println!("{}", output.display());
    Ok(())
}

fn resolve_model_path(path: &Path) -> Result<PathBuf, String> {
    if path.is_file() {
        return Ok(path.to_path_buf());
    }
    selected_model_path(path)?.ok_or_else(|| {
        format!(
            "speaker model not found in {}; place an ONNX file there",
            path.display()
        )
    })
}

#[derive(Clone)]
struct ClipData {
    embedding: Vec<f32>,
    samples: Option<Vec<f32>>,
    voiced_ms: u32,
    level_dbfs: f32,
}

struct SpeakerData {
    enrollment: Vec<ClipData>,
    test: Vec<ClipData>,
}

fn load_speakers(
    audio_dir: &Path,
    embedder: &mut SpeakerEmbedder,
) -> Result<HashMap<String, SpeakerData>, String> {
    let mut paths_by_speaker: HashMap<String, Vec<PathBuf>> = HashMap::new();
    for entry in fs::read_dir(audio_dir)
        .map_err(|error| format!("could not read {}: {error}", audio_dir.display()))?
    {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("wav") {
            continue;
        }
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| format!("invalid WAV name: {}", path.display()))?;
        let Some(speaker) = name
            .strip_prefix("bur_")
            .and_then(|value| value.split('_').next())
        else {
            continue;
        };
        paths_by_speaker
            .entry(speaker.to_owned())
            .or_default()
            .push(path);
    }

    let mut speakers = HashMap::new();
    for (speaker, mut paths) in paths_by_speaker {
        paths.sort();
        if paths.len() < ENROLLMENT_CLIPS + TEST_CLIPS_PER_CALL {
            return Err(format!(
                "speaker {speaker} has {} WAVs; need at least {}",
                paths.len(),
                ENROLLMENT_CLIPS + TEST_CLIPS_PER_CALL
            ));
        }
        let mut rng = XorShift::new(
            DEFAULT_SEED
                ^ speaker
                    .bytes()
                    .fold(0u64, |hash, byte| hash.rotate_left(5) ^ u64::from(byte)),
        );
        rng.shuffle(&mut paths);
        let mut enrollment = Vec::with_capacity(ENROLLMENT_CLIPS);
        for path in &paths {
            if enrollment.len() >= ENROLLMENT_CLIPS {
                break;
            }
            let Ok(samples) = read_wav(path) else {
                continue;
            };
            let Ok(embedding) = embedder.embed(&samples) else {
                continue;
            };
            enrollment.push(ClipData {
                embedding,
                samples: Some(samples.clone()),
                voiced_ms: measure_voiced_ms(&samples),
                level_dbfs: rms_dbfs(&samples),
            });
        }
        if enrollment.len() < ENROLLMENT_CLIPS {
            return Err(format!(
                "speaker {speaker} has only {} usable enrollment clips",
                enrollment.len()
            ));
        }
        let mut test = Vec::with_capacity(TEST_CLIPS_PER_CALL);
        for path in paths.iter().skip(ENROLLMENT_CLIPS) {
            if test.len() >= TEST_CLIPS_PER_CALL {
                break;
            }
            let Ok(samples) = read_wav(path) else {
                continue;
            };
            let Ok(embedding) = embedder.embed(&samples) else {
                continue;
            };
            let voiced_ms = measure_voiced_ms(&samples);
            let level_dbfs = rms_dbfs(&samples);
            test.push(ClipData {
                embedding,
                samples: Some(samples),
                voiced_ms,
                level_dbfs,
            });
        }
        if test.len() < TEST_CLIPS_PER_CALL {
            return Err(format!(
                "speaker {speaker} has only {} usable test clips",
                test.len()
            ));
        }
        speakers.insert(speaker, SpeakerData { enrollment, test });
    }
    Ok(speakers)
}

fn rms_dbfs(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return -120.0;
    }
    let mean_square =
        samples.iter().map(|sample| sample * sample).sum::<f32>() / samples.len() as f32;
    if mean_square <= f32::EPSILON {
        -120.0
    } else {
        20.0 * mean_square.sqrt().log10()
    }
}

fn measure_voiced_ms(samples: &[f32]) -> u32 {
    const FRAME_SAMPLES: usize = 512;
    const VOICE_FLOOR_DBFS: f32 = -50.0;
    let mut voiced_frames = 0usize;
    for frame in samples.chunks(FRAME_SAMPLES) {
        if rms_dbfs(frame) >= VOICE_FLOOR_DBFS {
            voiced_frames += 1;
        }
    }
    (voiced_frames as u32 * FRAME_SAMPLES as u32 * 1000 / SAMPLE_RATE as u32).min(4_000)
}

fn read_wav(path: &Path) -> Result<Vec<f32>, String> {
    let bytes =
        fs::read(path).map_err(|error| format!("could not read {}: {error}", path.display()))?;
    if bytes.len() < 12 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(format!("invalid RIFF/WAVE header: {}", path.display()));
    }
    let mut position = 12usize;
    let mut format = None;
    let mut data = None;
    while position + 8 <= bytes.len() {
        let chunk_id = &bytes[position..position + 4];
        let chunk_size = read_u32(&bytes[position + 4..position + 8])? as usize;
        let payload = position + 8;
        let end = payload
            .checked_add(chunk_size)
            .ok_or_else(|| format!("invalid chunk size in {}", path.display()))?;
        if end > bytes.len() {
            return Err(format!("truncated chunk in {}", path.display()));
        }
        if chunk_id == b"fmt " {
            format = Some(parse_format(&bytes[payload..end], path)?);
        } else if chunk_id == b"data" {
            data = Some(&bytes[payload..end]);
        }
        position = end + chunk_size % 2;
    }
    let format = format.ok_or_else(|| format!("missing fmt chunk: {}", path.display()))?;
    let data = data.ok_or_else(|| format!("missing data chunk: {}", path.display()))?;
    if format.audio_format != 1 || format.channels != 1 || format.bits_per_sample != 16 {
        return Err(format!(
            "expected mono 16-bit PCM in {}; got format={}, channels={}, bits={}",
            path.display(),
            format.audio_format,
            format.channels,
            format.bits_per_sample
        ));
    }
    let mut samples = Vec::with_capacity(data.len() / 2);
    for pair in data.chunks_exact(2) {
        samples.push(f32::from(read_i16(pair)?) / 32_768.0);
    }
    let samples = resample(&samples, format.sample_rate)?;
    if samples.is_empty() {
        return Err(format!("WAV is empty: {}", path.display()));
    }
    Ok(samples)
}

struct WavFormat {
    audio_format: u16,
    channels: u16,
    sample_rate: u32,
    bits_per_sample: u16,
}

fn parse_format(bytes: &[u8], path: &Path) -> Result<WavFormat, String> {
    if bytes.len() < 16 {
        return Err(format!("invalid fmt chunk: {}", path.display()));
    }
    Ok(WavFormat {
        audio_format: read_u16(&bytes[..2])?,
        channels: read_u16(&bytes[2..4])?,
        sample_rate: read_u32(&bytes[4..8])?,
        bits_per_sample: read_u16(&bytes[14..16])?,
    })
}

fn resample(samples: &[f32], source_rate: u32) -> Result<Vec<f32>, String> {
    if source_rate == 0 {
        return Err("WAV sample rate is zero".to_owned());
    }
    if source_rate == SAMPLE_RATE as u32 {
        return Ok(samples.to_vec());
    }
    let output_len = samples
        .len()
        .checked_mul(SAMPLE_RATE)
        .and_then(|value| value.checked_div(source_rate as usize))
        .ok_or("WAV resample length overflow")?;
    let mut output = Vec::with_capacity(output_len);
    for index in 0..output_len {
        let source = index as f64 * source_rate as f64 / SAMPLE_RATE as f64;
        let left = source.floor() as usize;
        let right = (left + 1).min(samples.len().saturating_sub(1));
        let fraction = source - left as f64;
        let value = if left >= samples.len() {
            0.0
        } else {
            samples[left] as f64 * (1.0 - fraction) + samples[right] as f64 * fraction
        };
        output.push(value as f32);
    }
    Ok(output)
}

fn read_u16(bytes: &[u8]) -> Result<u16, String> {
    if bytes.len() < 2 {
        return Err("truncated 16-bit value".to_owned());
    }
    Ok(u16::from_le_bytes([bytes[0], bytes[1]]))
}

fn read_i16(bytes: &[u8]) -> Result<i16, String> {
    Ok(read_u16(bytes)? as i16)
}

fn read_u32(bytes: &[u8]) -> Result<u32, String> {
    if bytes.len() < 4 {
        return Err("truncated 32-bit value".to_owned());
    }
    Ok(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
}

struct XorShift {
    state: u64,
}

impl XorShift {
    fn new(seed: u64) -> Self {
        Self { state: seed.max(1) }
    }

    fn next(&mut self) -> u64 {
        let mut value = self.state;
        value ^= value << 13;
        value ^= value >> 7;
        value ^= value << 17;
        self.state = value;
        value
    }

    fn shuffle<T>(&mut self, values: &mut [T]) {
        for index in (1..values.len()).rev() {
            let other = (self.next() as usize) % (index + 1);
            values.swap(index, other);
        }
    }
}

struct Utterance {
    speaker: String,
    embedding: Vec<f32>,
    voiced_ms: u32,
    level_dbfs: f32,
}

struct CallSpec {
    owner: String,
    utterances: Vec<Utterance>,
}

fn make_calls(speakers: &HashMap<String, SpeakerData>, ids: &[String], seed: u64) -> Vec<CallSpec> {
    let mut rng = XorShift::new(seed);
    let mut calls = Vec::with_capacity(ids.len());
    for owner_index in 0..ids.len() {
        let owner = ids[owner_index].clone();
        let others = [
            ids[(owner_index + 1) % ids.len()].clone(),
            ids[(owner_index + 2) % ids.len()].clone(),
        ];
        let mut utterances = Vec::with_capacity(TEST_CLIPS_PER_CALL);
        for round in 0..TEST_CLIPS_PER_SPEAKER {
            let mut order = [0usize, 1, 2];
            rng.shuffle(&mut order);
            for role in order {
                let speaker = if role == 0 {
                    owner.clone()
                } else {
                    others[role - 1].clone()
                };
                utterances.push(Utterance {
                    embedding: speakers[&speaker].test[round].embedding.clone(),
                    speaker: speaker.clone(),
                    voiced_ms: speakers[&speaker].test[round].voiced_ms,
                    level_dbfs: speakers[&speaker].test[round].level_dbfs,
                });
            }
        }
        calls.push(CallSpec { owner, utterances });
    }
    calls
}

fn unknown_reason_name(reason: &UnknownReason) -> &'static str {
    match reason {
        UnknownReason::TooShort => "too_short",
        UnknownReason::LowQuality => "low_quality",
        UnknownReason::GreyZone => "grey_zone",
        UnknownReason::CapReached => "cap_reached",
        UnknownReason::Candidate => "candidate",
    }
}

fn percentile(values: &mut [f32], percentile: f32) -> f32 {
    if values.is_empty() {
        return -120.0;
    }
    values.sort_by(|left, right| left.partial_cmp(right).unwrap_or(std::cmp::Ordering::Equal));
    let rank = ((percentile.clamp(0.0, 1.0) * (values.len() - 1) as f32).round()) as usize;
    values[rank.min(values.len() - 1)]
}

fn phantom_owner_report(
    speakers: &HashMap<String, SpeakerData>,
    embedder: &mut SpeakerEmbedder,
    config: &ProfileConfig,
) -> Result<Value, String> {
    let mut buckets = serde_json::Map::new();
    for (bucket_name, seconds) in [
        ("first_2s", 2usize),
        ("first_4s", 4usize),
        ("full", 4usize),
    ] {
        let mut owner_total = 0usize;
        let mut candidate = 0usize;
        let mut other = 0usize;
        let mut unknown = HashMap::<String, usize>::new();
        let mut cases = Vec::new();
        let mut levels = Vec::new();
        for (speaker, data) in speakers {
            let enrollment = data
                .enrollment
                .iter()
                .map(|clip| EnrollmentClip {
                    samples: clip.samples.clone().unwrap_or_default(),
                    voiced_ms: clip.voiced_ms,
                    embedding: clip.embedding.clone(),
                })
                .collect::<Vec<_>>();
            let mut profiles = Profiles::new(config.clone());
            profiles.reset_call();
            profiles
                .enroll_owner(speaker, &enrollment, -60.0)
                .map_err(|error| format!("could not enroll owner {speaker}: {error:?}"))?;
            for (index, clip) in data.test.iter().enumerate() {
                let samples = clip.samples.as_ref().ok_or_else(|| {
                    format!("missing samples for owner trial {speaker}/{index}")
                })?;
                let limit = (seconds * SAMPLE_RATE).min(samples.len());
                let trial = &samples[..limit];
                let embedding = embedder.embed(trial)?;
                let voiced_ms = if bucket_name == "first_2s" {
                    measure_voiced_ms(trial)
                } else {
                    measure_voiced_ms(trial)
                };
                let level_dbfs = rms_dbfs(trial);
                levels.push(level_dbfs);
                owner_total += 1;
                match profiles.classify(&embedding, voiced_ms, level_dbfs) {
                    ProfileLabel::Other { similarity, .. } => {
                        other += 1;
                        cases.push(json!({
                            "speaker": speaker,
                            "clip": index,
                            "label": "Other",
                            "similarity": similarity,
                            "levelDbfs": level_dbfs,
                            "voicedMs": voiced_ms
                        }));
                    }
                    ProfileLabel::Unknown { reason } => {
                        let reason_name = unknown_reason_name(&reason);
                        if reason_name == "candidate" {
                            candidate += 1;
                            cases.push(json!({
                                "speaker": speaker,
                                "clip": index,
                                "label": "Candidate",
                                "levelDbfs": level_dbfs,
                                "voicedMs": voiced_ms
                            }));
                        }
                        *unknown.entry(reason_name.to_owned()).or_insert(0) += 1;
                    }
                    ProfileLabel::Owner { .. } => {}
                }
            }
        }
        let mut level_sorted = levels.clone();
        let p10 = percentile(&mut level_sorted, 0.10);
        let p50 = percentile(&mut level_sorted, 0.50);
        let p90 = percentile(&mut level_sorted, 0.90);
        buckets.insert(
            bucket_name.to_owned(),
            json!({
                "ownerTrials": owner_total,
                "candidate": candidate,
                "other": other,
                "phantomOther": candidate + other,
                "unknown": unknown,
                "levelDbfs": {"p10": p10, "p50": p50, "p90": p90},
                "remainingCases": cases
            }),
        );
    }
    Ok(Value::Object(buckets))
}

#[derive(Clone)]
struct CandidateConfig {
    config: ProfileConfig,
    metrics: Metrics,
}

#[derive(Clone, Default)]
struct Metrics {
    calls: usize,
    rejected: usize,
    owner_correct: usize,
    owner_total: usize,
    false_owner: usize,
    other_total: usize,
    stable_speakers: usize,
    other_speakers: usize,
    wrong_other_labels: usize,
}

impl Metrics {
    fn owner_recognition(&self) -> f64 {
        ratio(self.owner_correct, self.owner_total)
    }

    fn false_owner_rate(&self) -> f64 {
        ratio(self.false_owner, self.other_total)
    }

    fn stable_rate(&self) -> f64 {
        ratio(self.stable_speakers, self.other_speakers)
    }

    fn wrong_other_rate(&self) -> f64 {
        ratio(self.wrong_other_labels, self.other_total)
    }

    fn rejection_rate(&self) -> f64 {
        ratio(self.rejected, self.calls)
    }

    fn passes(&self) -> bool {
        self.owner_recognition() >= 0.90
            && self.false_owner_rate() <= 0.02
            && self.stable_rate() >= 0.80
            && self.wrong_other_rate() <= 0.05
            && self.rejection_rate() <= 0.05
    }

    fn rank(&self) -> (f64, f64, f64, f64, f64) {
        (
            self.owner_recognition(),
            self.stable_rate(),
            -self.false_owner_rate(),
            -self.wrong_other_rate(),
            -self.rejection_rate(),
        )
    }
}

fn ratio(numerator: usize, denominator: usize) -> f64 {
    if denominator == 0 {
        0.0
    } else {
        numerator as f64 / denominator as f64
    }
}

fn evaluate_calls(
    calls: &[CallSpec],
    speakers: &HashMap<String, SpeakerData>,
    config: &ProfileConfig,
) -> Metrics {
    let mut metrics = Metrics::default();
    for call in calls {
        metrics.calls += 1;
        let mut profiles = Profiles::new(config.clone());
        profiles.reset_call();
        let enrollment = speakers[&call.owner]
            .enrollment
            .iter()
            .map(|clip| EnrollmentClip {
                samples: clip.samples.clone().unwrap_or_default(),
                voiced_ms: clip.voiced_ms,
                embedding: clip.embedding.clone(),
            })
            .collect::<Vec<_>>();
        if profiles.enroll_owner("owner", &enrollment, -60.0).is_err() {
            metrics.rejected += 1;
            continue;
        }

        let mut labels_by_speaker: HashMap<String, Vec<ProfileLabel>> = HashMap::new();
        for utterance in &call.utterances {
            let label = profiles.classify(
                &utterance.embedding,
                utterance.voiced_ms,
                utterance.level_dbfs,
            );
            if utterance.speaker == call.owner {
                metrics.owner_total += 1;
                if matches!(label, ProfileLabel::Owner { .. }) {
                    metrics.owner_correct += 1;
                }
            } else {
                metrics.other_total += 1;
                if matches!(label, ProfileLabel::Owner { .. }) {
                    metrics.false_owner += 1;
                }
                labels_by_speaker
                    .entry(utterance.speaker.clone())
                    .or_default()
                    .push(label);
            }
        }
        for labels in labels_by_speaker.values() {
            metrics.other_speakers += 1;
            let stable = stable_id(labels);
            if stable.is_some() {
                metrics.stable_speakers += 1;
            }
            for label in labels {
                if let ProfileLabel::Other { id, .. } = label {
                    if stable.as_deref() != Some(id.as_str()) {
                        metrics.wrong_other_labels += 1;
                    }
                }
            }
        }
    }
    metrics
}

fn stable_id(labels: &[ProfileLabel]) -> Option<String> {
    let first = labels.iter().take(3).find_map(|label| match label {
        ProfileLabel::Other { id, .. } => Some(id.clone()),
        _ => None,
    })?;
    if labels.iter().all(|label| match label {
        ProfileLabel::Other { id, .. } => id == &first,
        _ => true,
    }) {
        Some(first)
    } else {
        None
    }
}

fn threshold_configs() -> Vec<ProfileConfig> {
    let owner_matches = [0.53, 0.55, 0.57];
    let owner_floors = [0.50, 0.52, 0.54];
    let other_matches = [0.53, 0.55, 0.57];
    let candidate_matches = [0.53, 0.55, 0.57];
    let grey_floors = [0.50, 0.52, 0.54];
    let pairwise = [0.70, 0.75, 0.80];
    let mut configs = Vec::new();
    for owner_match in owner_matches {
        for owner_floor in owner_floors {
            if owner_floor >= owner_match {
                continue;
            }
            for other_match in other_matches {
                for candidate_match in candidate_matches {
                    for grey_floor in grey_floors {
                        if grey_floor >= other_match || grey_floor >= candidate_match {
                            continue;
                        }
                        for min_pairwise_cosine in pairwise {
                            if other_match > candidate_match {
                                continue;
                            }
                            let config = ProfileConfig {
                                owner_match,
                                owner_match_short: Some(owner_match),
                                owner_match_long: owner_match,
                                owner_grey_zone_floor: owner_floor,
                                other_match,
                                candidate_match,
                                grey_zone_floor: grey_floor,
                                min_pairwise_cosine,
                                ..ProfileConfig::default()
                            };
                            if config.validate().is_ok() {
                                configs.push(config);
                            }
                        }
                    }
                }
            }
        }
    }
    configs
}

fn config_json(config: &ProfileConfig) -> Value {
    json!({
        "owner_match": config.owner_match,
        "owner_grey_zone_floor": config.owner_grey_zone_floor,
        "other_match": config.other_match,
        "candidate_match": config.candidate_match,
        "grey_zone_floor": config.grey_zone_floor,
        "min_pairwise_cosine": config.min_pairwise_cosine
    })
}

fn metrics_json(metrics: &Metrics) -> Value {
    json!({
        "calls": metrics.calls,
        "rejected": metrics.rejected,
        "owner_recognition": metrics.owner_recognition(),
        "false_owner_rate": metrics.false_owner_rate(),
        "stable_other_rate": metrics.stable_rate(),
        "another_person_label_rate": metrics.wrong_other_rate(),
        "enrollment_rejection_rate": metrics.rejection_rate(),
        "passes": metrics.passes()
    })
}
