use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use moe_spk::{
    embedder::{model_sha256, selected_model_path, SpeakerEmbedder, MAX_INPUT_SAMPLES},
    profiles::{
        EnrollmentClip, PitchBand, ProfileConfig, ProfileLabel, Profiles, UnknownReason,
        SAMPLE_RATE,
    },
};
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use tauri::path::BaseDirectory;
use tauri::{Manager, Runtime, State};

const MODEL_DIRECTORY: &str = "models/spk";
const OWNER_DIRECTORY: &str = "speaker";
const OWNER_FILE: &str = "owner.json";
const MAX_HEADER_BYTES: usize = 8 * 1024;
const MAX_PCM_BYTES: usize = MAX_INPUT_SAMPLES * std::mem::size_of::<f32>();
const MAX_CLASSIFICATION_SECONDS: usize = 4;
const MAX_CLASSIFICATION_SAMPLES: usize = SAMPLE_RATE * MAX_CLASSIFICATION_SECONDS;
const MINIMUM_ENROLLMENT_LEVEL_DBFS: f32 = -55.0;
const OWNER_SCHEMA_VERSION: u32 = 1;
const CAPTURE_PROFILE_SCHEMA_VERSION: u32 = 1;
static NEXT_TEMP_FILE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone)]
pub struct SpeakerState {
    model_directory: PathBuf,
    resource_directory: PathBuf,
    model_override: Option<PathBuf>,
    owner_path: PathBuf,
    inner: Arc<Mutex<SpeakerInner>>,
    model_hash_cache: Arc<Mutex<Option<ModelHashCache>>>,
}

#[derive(Clone, Debug)]
struct ModelHashCache {
    path: PathBuf,
    size: u64,
    modified: SystemTime,
    hash: String,
}

struct SpeakerInner {
    embedder: Option<SpeakerEmbedder>,
    loaded_model_path: Option<PathBuf>,
    profiles: Profiles,
    owner_record: Option<OwnerProfileRecord>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct CaptureProfile {
    schema_version: u32,
    agc: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct OwnerProfileRecord {
    schema_version: u32,
    name: String,
    centroid: Vec<f32>,
    model_sha256: String,
    created_at_unix_ms: u128,
    #[serde(default)]
    capture_profile: Option<CaptureProfile>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EnrollmentClipMetadata {
    samples: usize,
    voiced_ms: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakerStatus {
    model_installed: bool,
    model_sha256: Option<String>,
    owner_enrolled: bool,
    owner_name: Option<String>,
    needs_reenroll: bool,
    capture_mismatch: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassificationResponse {
    label: &'static str,
    id: Option<String>,
    sim: Option<f32>,
    owner_similarity: Option<f32>,
    best_other_similarity: Option<f32>,
    unknown_reason: Option<&'static str>,
    pitch_band: Option<&'static str>,
    f0_hz: Option<f32>,
    latency_ms: f64,
}

pub fn init<R: Runtime>(app: &tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    let app_data = app.path().app_data_dir()?;
    let owner_path = app_data.join(OWNER_DIRECTORY).join(OWNER_FILE);
    let model_directory = app_data.join(MODEL_DIRECTORY);
    let resource_directory = app
        .path()
        .resolve("resources/models/spk", BaseDirectory::Resource)?;
    let model_override = env::var_os("MOE_SPK_MODEL").map(PathBuf::from);

    let mut profiles = Profiles::with_defaults();
    let owner_record = match load_owner_record(&owner_path) {
        Ok(record) => record,
        Err(error) => {
            log::error!("Ignoring invalid speaker owner profile: {error}");
            None
        }
    };
    let owner_record = match owner_record {
        Some(record) => {
            if let Err(error) = profiles.set_config(ProfileConfig::for_model(&record.model_sha256))
            {
                log::error!("Ignoring invalid speaker profile configuration: {error}");
                None
            } else {
                match profiles.restore_owner(&record.name, record.centroid.clone()) {
                    Ok(()) => Some(record),
                    Err(error) => {
                        log::error!("Ignoring invalid speaker owner profile: {error}");
                        None
                    }
                }
            }
        }
        None => None,
    };

    app.manage(SpeakerState {
        model_directory,
        resource_directory,
        model_override,
        owner_path,
        inner: Arc::new(Mutex::new(SpeakerInner {
            embedder: None,
            loaded_model_path: None,
            profiles,
            owner_record,
        })),
        model_hash_cache: Arc::default(),
    });
    Ok(())
}

impl SpeakerState {
    fn resolve_model_path(&self) -> Result<Option<PathBuf>, String> {
        if let Some(path) = &self.model_override {
            return if path.is_file() {
                Ok(Some(path.clone()))
            } else {
                Err(format!(
                    "speaker model not installed at MOE_SPK_MODEL path {}",
                    path.display()
                ))
            };
        }
        if self.model_directory.is_dir() {
            if let Some(path) = selected_model_path(&self.model_directory)? {
                return Ok(Some(path));
            }
        }
        if self.resource_directory.is_dir() {
            return selected_model_path(&self.resource_directory);
        }
        Ok(None)
    }

    fn ensure_embedder<'a>(
        &self,
        inner: &'a mut SpeakerInner,
        model_path: Option<&Path>,
    ) -> Result<&'a mut SpeakerEmbedder, String> {
        let model_path = model_path.ok_or_else(|| "speaker model not installed".to_owned())?;
        if inner.loaded_model_path.as_deref() != Some(model_path) {
            inner.embedder = None;
            inner.loaded_model_path = None;
        }
        if inner.embedder.is_none() {
            let embedder = SpeakerEmbedder::load(model_path)?;
            inner.loaded_model_path = Some(model_path.to_owned());
            inner.embedder = Some(embedder);
        }
        inner
            .embedder
            .as_mut()
            .ok_or_else(|| "speaker model could not be loaded".to_owned())
    }

    fn status_sync(&self, current_agc: Option<bool>) -> Result<SpeakerStatus, String> {
        let model_path = match self.resolve_model_path() {
            Ok(path) => path,
            Err(error) => {
                log::error!("Speaker model is unavailable: {error}");
                None
            }
        };
        let hash = model_path
            .as_deref()
            .and_then(|path| match self.cached_model_hash(path) {
                Ok(hash) => Some(hash),
                Err(error) => {
                    log::error!("Could not inspect speaker model: {error}");
                    None
                }
            });
        let model_installed = hash
            .as_deref()
            .is_some_and(|hash| model_is_installed(hash, !cfg!(debug_assertions)));
        let inner = self
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        let owner_record = inner.owner_record.as_ref();
        let needs_reenroll =
            owner_record.is_some_and(|owner| owner_needs_reenroll(owner, hash.as_deref()));
        let capture_mismatch = owner_record
            .and_then(|owner| owner.capture_profile.as_ref())
            .is_some_and(|profile| capture_profile_mismatch(profile, current_agc));
        Ok(SpeakerStatus {
            model_installed,
            model_sha256: hash,
            owner_enrolled: owner_record.is_some(),
            owner_name: owner_record.map(|owner| owner.name.clone()),
            needs_reenroll,
            capture_mismatch,
        })
    }

    fn cached_model_hash(&self, path: &Path) -> Result<String, String> {
        let metadata = fs::metadata(path).map_err(|error| {
            format!(
                "could not inspect speaker model {}: {error}",
                path.display()
            )
        })?;
        if !metadata.is_file() {
            return Err(format!(
                "speaker model path is not a file: {}",
                path.display()
            ));
        }
        let modified = metadata
            .modified()
            .map_err(|error| format!("could not read speaker model timestamp: {error}"))?;
        let size = metadata.len();
        let mut cache = self
            .model_hash_cache
            .lock()
            .map_err(|_| "speaker model hash cache is unavailable".to_owned())?;
        cached_model_hash(&mut cache, path, size, modified, || model_sha256(path))
    }

    fn delete_owner_sync(&self) -> Result<(), String> {
        self.delete_owner_sync_with(|path| fs::remove_file(path))
    }

    fn delete_owner_sync_with(
        &self,
        remove_file: impl FnOnce(&Path) -> std::io::Result<()>,
    ) -> Result<(), String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        match remove_file(&self.owner_path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("could not delete owner profile: {error}")),
        }
        inner.profiles = Profiles::with_defaults();
        inner.owner_record = None;
        inner.embedder = None;
        inner.loaded_model_path = None;
        Ok(())
    }

    fn reset_call_sync(&self) -> Result<(), String> {
        self.inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?
            .profiles
            .reset_call();
        Ok(())
    }

    fn unload_sync(&self) -> Result<(), String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        inner.embedder = None;
        inner.loaded_model_path = None;
        Ok(())
    }

    fn enroll_sync(
        &self,
        name: &str,
        metadata: &[EnrollmentClipMetadata],
        bytes: &[u8],
        capture_agc: Option<bool>,
    ) -> Result<EnrollmentResponse, String> {
        let samples = decode_pcm(bytes)?;
        validate_enrollment_metadata(metadata, samples.len())?;
        let clips = split_enrollment_samples(samples, metadata);
        let model_path = self.resolve_model_path()?;
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        let model_hash = self
            .ensure_embedder(&mut inner, model_path.as_deref())?
            .model_sha256()
            .to_owned();
        let total_voiced_ms = metadata.iter().map(|clip| u64::from(clip.voiced_ms)).sum();
        if let Some(record) = inner.owner_record.as_ref() {
            let reason = if owner_needs_reenroll(record, Some(&model_hash)) {
                "owner profile uses a different model; delete it before reenrolling"
            } else {
                "owner is already enrolled"
            };
            return Ok(EnrollmentResponse {
                ok: false,
                reason: Some(reason.into()),
                voiced_ms: total_voiced_ms,
            });
        }
        let mut enrollment_clips = Vec::with_capacity(clips.len());
        for (samples, voiced_ms) in clips {
            let embedding = self
                .ensure_embedder(&mut inner, model_path.as_deref())?
                .embed(&samples)?;
            enrollment_clips.push(EnrollmentClip {
                samples,
                voiced_ms,
                embedding,
            });
        }
        let mut profiles = inner.profiles.clone();
        profiles.set_config(ProfileConfig::for_model(&model_hash))?;
        let total_voiced_ms = enrollment_clips
            .iter()
            .map(|clip| u64::from(clip.voiced_ms))
            .sum();
        let voiced_ms =
            match profiles.enroll_owner(name, &enrollment_clips, MINIMUM_ENROLLMENT_LEVEL_DBFS) {
                Ok(voiced_ms) => voiced_ms,
                Err(error) => {
                    return Ok(EnrollmentResponse {
                        ok: false,
                        reason: Some(error.to_string()),
                        voiced_ms: total_voiced_ms,
                    })
                }
            };
        let record = OwnerProfileRecord {
            schema_version: OWNER_SCHEMA_VERSION,
            name: profiles
                .owner_name()
                .ok_or_else(|| "owner profile was not created".to_owned())?
                .to_owned(),
            centroid: profiles
                .owner_centroid()
                .ok_or_else(|| "owner profile centroid is missing".to_owned())?
                .to_vec(),
            model_sha256: model_hash,
            created_at_unix_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|error| error.to_string())?
                .as_millis(),
            capture_profile: capture_profile_for(capture_agc),
        };
        write_owner_record(&self.owner_path, &record)?;
        inner.profiles = profiles;
        inner.owner_record = Some(record);
        Ok(EnrollmentResponse {
            ok: true,
            reason: None,
            voiced_ms,
        })
    }

    fn classify_sync(
        &self,
        samples: &[f32],
        voiced_ms: u32,
    ) -> Result<ClassificationResponse, String> {
        let started = std::time::Instant::now();
        let model_path = self.resolve_model_path()?;
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        let model_hash = self
            .ensure_embedder(&mut inner, model_path.as_deref())?
            .model_sha256()
            .to_owned();
        if let Some(record) = inner.owner_record.as_ref() {
            require_owner_model_match(record, &model_hash)?;
        }
        inner
            .profiles
            .set_config(ProfileConfig::for_model(&model_hash))?;
        let embedding = self
            .ensure_embedder(&mut inner, model_path.as_deref())?
            .embed(samples)?;
        let pitch = inner.profiles.pitch_band(samples);
        let level_dbfs = rms_dbfs(samples);
        let (owner_similarity, best_other_similarity) =
            inner.profiles.similarity_scores(&embedding);
        let classified = inner.profiles.classify(&embedding, voiced_ms, level_dbfs);
        let (label, id, sim, unknown_reason) = match classified {
            ProfileLabel::Owner { similarity } => (
                "Owner",
                inner.profiles.owner_name().map(str::to_owned),
                Some(similarity),
                None,
            ),
            ProfileLabel::Other { id, similarity } => ("Other", Some(id), Some(similarity), None),
            ProfileLabel::Unknown { reason } => (
                "Unknown",
                None,
                None,
                Some(Self::unknown_reason_name(reason)),
            ),
        };
        let (pitch_band, f0_hz) = match pitch {
            Some(pitch) => (Some(pitch_band_name(pitch.band)), Some(pitch.f0_median_hz)),
            None => (None, None),
        };
        Ok(ClassificationResponse {
            label,
            id,
            sim,
            owner_similarity,
            best_other_similarity,
            unknown_reason,
            pitch_band,
            f0_hz,
            latency_ms: started.elapsed().as_secs_f64() * 1000.0,
        })
    }

    fn unknown_reason_name(reason: UnknownReason) -> &'static str {
        match reason {
            UnknownReason::TooShort => "too_short",
            UnknownReason::LowQuality => "low_quality",
            UnknownReason::GreyZone => "grey_zone",
            UnknownReason::CapReached => "cap_reached",
            UnknownReason::Candidate => "candidate",
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrollmentResponse {
    ok: bool,
    reason: Option<String>,
    voiced_ms: u64,
}

#[tauri::command]
pub async fn spk_status(
    agc: Option<bool>,
    state: State<'_, SpeakerState>,
) -> Result<SpeakerStatus, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.status_sync(agc))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spk_enroll(
    request: Request<'_>,
    state: State<'_, SpeakerState>,
) -> Result<EnrollmentResponse, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw PCM bytes are required".into());
    };
    if bytes.len() > MAX_PCM_BYTES {
        return Err("enrollment audio must not exceed 20 seconds at 16 kHz".into());
    }
    let name = required_header(&request, "x-spk-owner-name")?;
    let name = percent_decode_header(name)?;
    let metadata_text = required_header(&request, "x-spk-clips")?;
    let metadata: Vec<EnrollmentClipMetadata> = parse_header_json(metadata_text)?;
    let capture_agc = parse_capture_agc_header(
        request
            .headers()
            .get("x-spk-capture-agc")
            .map(|value| value.to_str().unwrap_or("")),
    )?;
    let body = bytes.to_vec();
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state.enroll_sync(&name, &metadata, &body, capture_agc)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spk_classify(
    request: Request<'_>,
    state: State<'_, SpeakerState>,
) -> Result<ClassificationResponse, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw PCM bytes are required".into());
    };
    let voiced_ms = required_header(&request, "x-spk-voiced-ms")?
        .parse::<u32>()
        .map_err(|_| "x-spk-voiced-ms must be an unsigned integer")?;
    let body = bytes.to_vec();
    let samples = decode_pcm(&body)?;
    let maximum_voiced_ms = (samples.len() as u64 * 1000 / SAMPLE_RATE as u64) as u32;
    if voiced_ms > maximum_voiced_ms {
        return Err("voiced time cannot exceed the PCM duration".into());
    }
    let (samples, voiced_ms) = cap_classification_audio(&samples, voiced_ms);
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.classify_sync(&samples, voiced_ms))
        .await
        .map_err(|error| error.to_string())?
}

fn cap_classification_audio(samples: &[f32], voiced_ms: u32) -> (Vec<f32>, u32) {
    let capped = samples
        .iter()
        .take(MAX_CLASSIFICATION_SAMPLES)
        .copied()
        .collect();
    (
        capped,
        voiced_ms.min(MAX_CLASSIFICATION_SECONDS as u32 * 1000),
    )
}

#[tauri::command]
pub async fn spk_reset_call(state: State<'_, SpeakerState>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.reset_call_sync())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spk_delete_owner(state: State<'_, SpeakerState>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.delete_owner_sync())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spk_unload(state: State<'_, SpeakerState>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.unload_sync())
        .await
        .map_err(|error| error.to_string())?
}

fn required_header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, String> {
    let value = request
        .headers()
        .get(name)
        .ok_or_else(|| format!("{name} header is required"))?
        .to_str()
        .map_err(|_| format!("{name} header must be valid ASCII"))?;
    if value.len() > MAX_HEADER_BYTES {
        return Err(format!("{name} header exceeds the 8 KB limit"));
    }
    Ok(value)
}

fn parse_header_json<T: for<'de> Deserialize<'de>>(value: &str) -> Result<T, String> {
    serde_json::from_str(value).map_err(|error| format!("invalid speaker metadata header: {error}"))
}

fn percent_decode_header(value: &str) -> Result<String, String> {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return Err("owner name header contains invalid percent encoding".into());
            }
            let high = hex_nibble(bytes[index + 1])
                .ok_or("owner name header contains invalid percent encoding")?;
            let low = hex_nibble(bytes[index + 2])
                .ok_or("owner name header contains invalid percent encoding")?;
            decoded.push(high * 16 + low);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).map_err(|_| "owner name header is not valid UTF-8".into())
}

fn hex_nibble(value: u8) -> Option<u8> {
    match value {
        b'0'..=b'9' => Some(value - b'0'),
        b'a'..=b'f' => Some(value - b'a' + 10),
        b'A'..=b'F' => Some(value - b'A' + 10),
        _ => None,
    }
}

fn decode_pcm(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() > MAX_PCM_BYTES {
        return Err("speaker audio must not exceed 20 seconds at 16 kHz".into());
    }
    if bytes.is_empty() || !bytes.len().is_multiple_of(std::mem::size_of::<f32>()) {
        return Err("speaker PCM must contain float32 samples".into());
    }
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect();
    if samples.iter().any(|sample| !sample.is_finite()) {
        return Err("speaker PCM contains a non-finite sample".into());
    }
    Ok(samples)
}

fn validate_enrollment_metadata(
    metadata: &[EnrollmentClipMetadata],
    sample_count: usize,
) -> Result<(), String> {
    if metadata.is_empty() || metadata.len() > 40 {
        return Err("enrollment metadata must contain 1 to 40 clips".into());
    }
    let mut total_samples = 0usize;
    for (index, clip) in metadata.iter().enumerate() {
        if clip.samples < SAMPLE_RATE / 2 {
            return Err(format!(
                "enrollment clip {index} must be at least 0.5 seconds"
            ));
        }
        total_samples = total_samples
            .checked_add(clip.samples)
            .ok_or_else(|| "enrollment sample count overflow".to_owned())?;
        let duration_ms = clip.samples as u64 * 1000 / SAMPLE_RATE as u64;
        if u64::from(clip.voiced_ms) > duration_ms {
            return Err(format!(
                "enrollment clip {index} voiced time exceeds its duration"
            ));
        }
    }
    if total_samples != sample_count {
        return Err("enrollment clip sample counts do not match the PCM body".into());
    }
    Ok(())
}

fn split_enrollment_samples(
    samples: Vec<f32>,
    metadata: &[EnrollmentClipMetadata],
) -> Vec<(Vec<f32>, u32)> {
    let mut samples = samples.into_iter();
    metadata
        .iter()
        .map(|clip| {
            (
                samples.by_ref().take(clip.samples).collect(),
                clip.voiced_ms,
            )
        })
        .collect()
}

fn rms_dbfs(samples: &[f32]) -> f32 {
    let rms = (samples
        .iter()
        .map(|sample| f64::from(*sample) * f64::from(*sample))
        .sum::<f64>()
        / samples.len() as f64)
        .sqrt();
    if rms > 0.0 {
        (20.0 * rms.log10()) as f32
    } else {
        -120.0
    }
}

fn pitch_band_name(band: PitchBand) -> &'static str {
    match band {
        PitchBand::Low => "Low",
        PitchBand::Mid => "Mid",
        PitchBand::High => "High",
    }
}

fn capture_profile_for(capture_agc: Option<bool>) -> Option<CaptureProfile> {
    capture_agc.map(|agc| CaptureProfile {
        schema_version: CAPTURE_PROFILE_SCHEMA_VERSION,
        agc,
    })
}

/// A mismatch is only reported when both the enrolment settings and the current call
/// setting are known; an old `owner.json` without `captureProfile` is treated as unknown.
fn capture_profile_mismatch(profile: &CaptureProfile, current_agc: Option<bool>) -> bool {
    current_agc.is_some_and(|agc| profile.agc != agc)
}

fn parse_capture_agc_header(value: Option<&str>) -> Result<Option<bool>, String> {
    match value {
        None => Ok(None),
        Some("true") => Ok(Some(true)),
        Some("false") => Ok(Some(false)),
        Some(_) => Err("x-spk-capture-agc must be true or false".into()),
    }
}

fn load_owner_record(path: &Path) -> Result<Option<OwnerProfileRecord>, String> {
    let contents = match fs::read(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("could not read owner profile: {error}")),
    };
    let record: OwnerProfileRecord = serde_json::from_slice(&contents)
        .map_err(|error| format!("could not parse owner profile: {error}"))?;
    if record.schema_version != OWNER_SCHEMA_VERSION {
        return Err(format!(
            "unsupported owner profile schema version {}",
            record.schema_version
        ));
    }
    if record.model_sha256.len() != 64
        || !record
            .model_sha256
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("owner profile has an invalid model SHA-256".into());
    }
    if record.centroid.is_empty() || record.centroid.iter().any(|value| !value.is_finite()) {
        return Err("owner profile has an invalid centroid".into());
    }
    Ok(Some(record))
}

fn owner_needs_reenroll(record: &OwnerProfileRecord, current_model_sha256: Option<&str>) -> bool {
    current_model_sha256.is_some_and(|sha256| record.model_sha256 != sha256)
}

fn model_is_installed(model_sha256: &str, release_build: bool) -> bool {
    moe_spk::embedder::check_model_ship_gate(
        model_sha256,
        release_build,
        moe_spk::embedder::APPROVED_SHIP_MODELS,
    )
    .is_ok()
}

fn cached_model_hash(
    cache: &mut Option<ModelHashCache>,
    path: &Path,
    size: u64,
    modified: SystemTime,
    read_hash: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    if let Some(entry) = cache.as_ref() {
        if entry.path == path && entry.size == size && entry.modified == modified {
            return Ok(entry.hash.clone());
        }
    }
    let hash = read_hash()?;
    *cache = Some(ModelHashCache {
        path: path.to_owned(),
        size,
        modified,
        hash: hash.clone(),
    });
    Ok(hash)
}

fn require_owner_model_match(
    record: &OwnerProfileRecord,
    current_model_sha256: &str,
) -> Result<(), String> {
    if owner_needs_reenroll(record, Some(current_model_sha256)) {
        Err("owner profile must be reenrolled for the installed speaker model".into())
    } else {
        Ok(())
    }
}

fn write_owner_record(path: &Path, record: &OwnerProfileRecord) -> Result<(), String> {
    let directory = path
        .parent()
        .ok_or_else(|| "owner profile path has no parent directory".to_owned())?;
    fs::create_dir_all(directory).map_err(|error| {
        format!(
            "could not create owner profile directory {}: {error}",
            directory.display()
        )
    })?;
    let sequence = NEXT_TEMP_FILE.fetch_add(1, Ordering::Relaxed);
    let temporary_path = directory.join(format!(".owner-{}-{sequence}.tmp", std::process::id()));
    let result = (|| {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary_path)
            .map_err(|error| format!("could not create temporary owner profile: {error}"))?;
        let contents = serde_json::to_vec(record)
            .map_err(|error| format!("could not serialize owner profile: {error}"))?;
        file.write_all(&contents)
            .map_err(|error| format!("could not write owner profile: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("could not sync owner profile: {error}"))?;
        replace_file(&temporary_path, path)
            .map_err(|error| format!("could not atomically save owner profile: {error}"))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary_path);
    }
    result
}

#[cfg(windows)]
fn replace_file(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "Kernel32")]
    extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }

    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;
    let existing: Vec<u16> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let new: Vec<u16> = to.as_os_str().encode_wide().chain(Some(0)).collect();
    // Both paths share a directory, keeping the replacement on one volume.
    let replaced = unsafe {
        MoveFileExW(
            existing.as_ptr(),
            new.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if replaced == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn replace_file(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::rename(from, to)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classification_audio_is_capped_at_four_seconds_but_enrollment_is_not() {
        let samples = vec![0.25f32; SAMPLE_RATE * 20];
        let (capped, voiced_ms) = cap_classification_audio(&samples, 20_000);
        assert_eq!(capped.len(), SAMPLE_RATE * 4);
        assert_eq!(voiced_ms, 4_000);
        assert_eq!(samples.len(), SAMPLE_RATE * 20);
    }

    #[test]
    fn release_gate_feature_is_off() {
        assert!(!std::hint::black_box(moe_spk::DEV_MODELS_ENABLED));
    }

    fn temporary_directory() -> PathBuf {
        let path = env::temp_dir().join(format!(
            "moe-spk-state-{}-{}",
            std::process::id(),
            NEXT_TEMP_FILE.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn test_record(model_sha256: &str) -> OwnerProfileRecord {
        OwnerProfileRecord {
            schema_version: OWNER_SCHEMA_VERSION,
            name: "owner-parker".into(),
            centroid: vec![0.6, 0.8],
            model_sha256: model_sha256.into(),
            created_at_unix_ms: 123,
            capture_profile: None,
        }
    }

    fn test_state(directory: &Path, model_path: Option<PathBuf>) -> SpeakerState {
        let owner_path = directory.join(OWNER_DIRECTORY).join(OWNER_FILE);
        let record = test_record(&"a".repeat(64));
        write_owner_record(&owner_path, &record).unwrap();
        let mut profiles = Profiles::with_defaults();
        profiles
            .restore_owner(&record.name, record.centroid.clone())
            .unwrap();
        SpeakerState {
            model_directory: directory.join(MODEL_DIRECTORY),
            resource_directory: directory.join("resources").join(MODEL_DIRECTORY),
            model_override: model_path,
            owner_path,
            inner: Arc::new(Mutex::new(SpeakerInner {
                embedder: None,
                loaded_model_path: None,
                profiles,
                owner_record: Some(record),
            })),
            model_hash_cache: Arc::default(),
        }
    }

    #[test]
    fn owner_can_be_deleted_without_a_model() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        state.delete_owner_sync().unwrap();
        assert!(!state.owner_path.exists());
        let inner = state.inner.lock().unwrap();
        assert!(inner.owner_record.is_none());
        assert!(!inner.profiles.owner_enrolled());
        assert!(inner.embedder.is_none());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn owner_can_be_deleted_when_the_installed_model_is_release_refused() {
        let directory = temporary_directory();
        let model_path = directory.join("not-approved.onnx");
        fs::write(&model_path, b"not an approved model").unwrap();
        let hash = moe_spk::embedder::model_sha256(&model_path).unwrap();
        assert!(moe_spk::embedder::check_model_ship_gate(
            &hash,
            true,
            moe_spk::embedder::APPROVED_SHIP_MODELS
        )
        .is_err());
        let state = test_state(&directory, Some(model_path));
        state.delete_owner_sync().unwrap();
        assert!(!state.owner_path.exists());
        assert!(state.inner.lock().unwrap().owner_record.is_none());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn deleting_an_already_absent_owner_is_ok() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        fs::remove_file(&state.owner_path).unwrap();
        state.delete_owner_sync().unwrap();
        assert!(state.inner.lock().unwrap().owner_record.is_none());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn reset_and_unload_succeed_without_a_model_or_loading_one() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        state.reset_call_sync().unwrap();
        state.unload_sync().unwrap();
        let inner = state.inner.lock().unwrap();
        assert!(inner.embedder.is_none());
        assert_eq!(inner.profiles.owner_name(), Some("owner-parker"));
        assert!(inner.owner_record.is_some());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn model_independent_commands_work_without_a_model_and_with_an_unapproved_model() {
        for model_path in [None, Some(PathBuf::from("unapproved.onnx"))] {
            let directory = temporary_directory();
            let model_path = model_path.map(|relative| directory.join(relative));
            if let Some(path) = &model_path {
                fs::write(path, b"unapproved model bytes").unwrap();
                let hash = moe_spk::embedder::model_sha256(path).unwrap();
                assert!(moe_spk::embedder::check_model_ship_gate(
                    &hash,
                    true,
                    moe_spk::embedder::APPROVED_SHIP_MODELS,
                )
                .is_err());
            }
            let state = test_state(&directory, model_path);
            state.reset_call_sync().unwrap();
            state.unload_sync().unwrap();
            state.delete_owner_sync().unwrap();
            let inner = state.inner.lock().unwrap();
            assert!(inner.embedder.is_none());
            assert!(inner.owner_record.is_none());
            assert!(!inner.profiles.owner_enrolled());
            drop(inner);
            fs::remove_dir_all(directory).unwrap();
        }
    }

    #[test]
    fn status_reports_an_existing_gate_eligible_file_without_loading_onnx() {
        let directory = temporary_directory();
        let model_path = directory.join("model.onnx");
        fs::write(&model_path, b"test file; status checks path and gate only").unwrap();
        let state = test_state(&directory, Some(model_path.clone()));
        let status = state.status_sync(None).unwrap();
        let hash = moe_spk::embedder::model_sha256(&model_path).unwrap();
        let expected_installed = moe_spk::embedder::check_model_ship_gate(
            &hash,
            !cfg!(debug_assertions),
            moe_spk::embedder::APPROVED_SHIP_MODELS,
        )
        .is_ok();
        assert_eq!(status.model_installed, expected_installed);
        assert_eq!(status.model_sha256.as_deref(), Some(hash.as_str()));
        assert!(status.owner_enrolled);
        assert_eq!(status.owner_name.as_deref(), Some("owner-parker"));
        assert!(state.inner.lock().unwrap().embedder.is_none());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn status_keeps_owner_details_without_a_model_and_does_not_load() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        let status = state.status_sync(None).unwrap();
        assert!(!status.model_installed);
        assert!(status.model_sha256.is_none());
        assert!(status.owner_enrolled);
        assert_eq!(status.owner_name.as_deref(), Some("owner-parker"));
        assert!(!status.needs_reenroll);
        assert!(state.inner.lock().unwrap().embedder.is_none());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn status_hash_cache_reads_file_once_for_unchanged_metadata() {
        let mut cache = None;
        let path = Path::new("cached-model.onnx");
        let modified = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(123);
        let reads = std::cell::Cell::new(0);
        let first = cached_model_hash(&mut cache, path, 42, modified, || {
            reads.set(reads.get() + 1);
            Ok("hash-a".into())
        })
        .unwrap();
        let second = cached_model_hash(&mut cache, path, 42, modified, || {
            reads.set(reads.get() + 1);
            Ok("hash-b".into())
        })
        .unwrap();
        assert_eq!(first, "hash-a");
        assert_eq!(second, "hash-a");
        assert_eq!(reads.get(), 1);
    }

    #[test]
    fn status_marks_an_unapproved_model_uninstalled_in_release_kind() {
        assert!(!model_is_installed("unapproved-sha256", true));
    }

    #[test]
    fn failed_owner_file_removal_keeps_in_memory_profile_consistent() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        let expected = state.owner_path.clone();
        let error = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "test denial");
        assert!(state
            .delete_owner_sync_with(|path| {
                assert_eq!(path, expected);
                Err(error)
            })
            .is_err());
        assert!(state.owner_path.exists());
        let inner = state.inner.lock().unwrap();
        assert!(inner.owner_record.is_some());
        assert_eq!(inner.profiles.owner_name(), Some("owner-parker"));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn owner_profile_round_trips_and_model_hash_mismatch_is_detected() {
        let directory = temporary_directory();
        let path = directory.join(OWNER_FILE);
        let record = test_record(&"a".repeat(64));
        write_owner_record(&path, &record).unwrap();
        assert_eq!(load_owner_record(&path).unwrap().unwrap().name, record.name);
        assert!(!owner_needs_reenroll(&record, Some(&"a".repeat(64))));
        assert!(owner_needs_reenroll(&record, Some(&"b".repeat(64))));
        assert!(!owner_needs_reenroll(&record, None));
        assert!(require_owner_model_match(&record, &"a".repeat(64)).is_ok());
        assert!(require_owner_model_match(&record, &"b".repeat(64)).is_err());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn corrupt_owner_profile_is_reported_as_an_error_without_panicking() {
        let directory = temporary_directory();
        let path = directory.join(OWNER_FILE);
        fs::write(&path, b"{not json").unwrap();
        assert!(load_owner_record(&path)
            .unwrap_err()
            .contains("could not parse owner profile"));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn owner_profile_delete_removes_the_file() {
        let directory = temporary_directory();
        let path = directory.join(OWNER_FILE);
        write_owner_record(&path, &test_record(&"a".repeat(64))).unwrap();
        fs::remove_file(&path).unwrap();
        assert!(load_owner_record(&path).unwrap().is_none());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn owner_profile_write_replaces_an_existing_corrupt_file_atomically() {
        let directory = temporary_directory();
        let path = directory.join(OWNER_FILE);
        fs::write(&path, b"corrupt").unwrap();
        let record = test_record(&"a".repeat(64));
        write_owner_record(&path, &record).unwrap();
        assert_eq!(load_owner_record(&path).unwrap().unwrap().name, record.name);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn status_reports_missing_model_without_loading_or_mutating_profile_state() {
        let directory = temporary_directory();
        let state = SpeakerState {
            model_directory: directory.join(MODEL_DIRECTORY),
            resource_directory: directory.join("resources").join(MODEL_DIRECTORY),
            model_override: None,
            owner_path: directory.join(OWNER_DIRECTORY).join(OWNER_FILE),
            inner: Arc::new(Mutex::new(SpeakerInner {
                embedder: None,
                loaded_model_path: None,
                profiles: Profiles::with_defaults(),
                owner_record: None,
            })),
            model_hash_cache: Arc::default(),
        };
        let status = state.status_sync(None).unwrap();
        assert!(!status.model_installed);
        assert!(status.model_sha256.is_none());
        assert!(!status.owner_enrolled);
        assert!(!status.needs_reenroll);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn resolve_model_path_prefers_app_data_over_resource_directory() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        fs::create_dir_all(&state.model_directory).unwrap();
        fs::create_dir_all(&state.resource_directory).unwrap();
        let app_data_model = state.model_directory.join("app-data-model.onnx");
        let bundled_model = state.resource_directory.join("bundled-model.onnx");
        fs::write(&app_data_model, b"app data model").unwrap();
        fs::write(&bundled_model, b"bundled model").unwrap();

        let resolved = state.resolve_model_path().unwrap();
        assert_eq!(resolved, Some(app_data_model));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn resolve_model_path_falls_back_to_resource_directory_and_reports_status() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        fs::create_dir_all(&state.model_directory).unwrap();
        fs::create_dir_all(&state.resource_directory).unwrap();
        let bundled_model = state.resource_directory.join("bundled-model.onnx");
        fs::write(&bundled_model, b"bundled model").unwrap();

        let resolved = state.resolve_model_path().unwrap();
        assert_eq!(resolved, Some(bundled_model.clone()));
        let status = state.status_sync(None).unwrap();
        let hash = moe_spk::embedder::model_sha256(&bundled_model).unwrap();
        assert_eq!(status.model_sha256.as_deref(), Some(hash.as_str()));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn resolve_model_path_returns_none_when_both_directories_are_empty_or_missing() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        assert_eq!(state.resolve_model_path().unwrap(), None);
        fs::create_dir_all(&state.model_directory).unwrap();
        fs::create_dir_all(&state.resource_directory).unwrap();
        assert_eq!(state.resolve_model_path().unwrap(), None);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn resolve_model_path_ignores_non_onnx_files_in_app_data_and_falls_back_to_bundled() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        fs::create_dir_all(&state.model_directory).unwrap();
        fs::create_dir_all(&state.resource_directory).unwrap();
        fs::write(state.model_directory.join("README.txt"), b"notes").unwrap();
        let bundled_model = state.resource_directory.join("bundled-model.onnx");
        fs::write(&bundled_model, b"bundled model").unwrap();

        let resolved = state.resolve_model_path().unwrap();
        assert_eq!(resolved, Some(bundled_model));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn command_response_json_does_not_expose_embedding_arrays() {
        let response = ClassificationResponse {
            label: "Owner",
            id: Some("owner-parker".into()),
            sim: Some(0.95),
            owner_similarity: Some(0.95),
            best_other_similarity: Some(0.20),
            unknown_reason: None,
            pitch_band: Some("Mid"),
            f0_hz: Some(150.0),
            latency_ms: 2.5,
        };
        let json = serde_json::to_value(response).unwrap();
        assert_eq!(json.as_object().unwrap().len(), 9);
        assert!(!json
            .as_object()
            .unwrap()
            .values()
            .any(|value| value.is_array()));
    }

    #[test]
    fn percent_encoded_owner_names_support_utf8() {
        assert_eq!(percent_decode_header("owner-%e1%80%99").unwrap(), "owner-မ");
        assert!(percent_decode_header("%ff").is_err());
    }

    #[test]
    fn enrollment_metadata_must_match_pcm_and_stay_under_the_limit() {
        let valid = vec![
            EnrollmentClipMetadata {
                samples: 80_000,
                voiced_ms: 5_000,
            },
            EnrollmentClipMetadata {
                samples: 80_000,
                voiced_ms: 5_000,
            },
            EnrollmentClipMetadata {
                samples: 80_000,
                voiced_ms: 5_000,
            },
        ];
        assert!(validate_enrollment_metadata(&valid, 240_000).is_ok());
        assert!(validate_enrollment_metadata(&valid, 239_999).is_err());
    }

    #[test]
    fn spk_reset_profile_call_preserves_owner_only() {
        let mut profiles = Profiles::with_defaults();
        profiles
            .restore_owner("owner-parker", vec![1.0, 0.0])
            .unwrap();
        profiles.classify(&[0.0, 1.0], 1_000, -20.0);
        profiles.reset_call();
        assert!(profiles.owner_enrolled());
        assert_eq!(profiles.other_count(), 0);
    }

    #[test]
    fn serialized_classification_shape_contains_no_private_profile_data() {
        let response = ClassificationResponse {
            label: "Unknown",
            id: None,
            sim: None,
            owner_similarity: Some(0.62),
            best_other_similarity: Some(0.44),
            unknown_reason: Some("grey_zone"),
            pitch_band: None,
            f0_hz: None,
            latency_ms: 0.0,
        };
        let value = serde_json::to_value(response).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "label": "Unknown",
                "id": null,
                "sim": null,
                "ownerSimilarity": f64::from(0.62f32),
                "bestOtherSimilarity": f64::from(0.44f32),
                "unknownReason": "grey_zone",
                "pitchBand": null,
                "f0Hz": null,
                "latencyMs": 0.0
            })
        );
    }

    #[test]
    fn owner_record_without_capture_profile_loads_as_unknown() {
        let directory = temporary_directory();
        let path = directory.join(OWNER_FILE);
        let json = format!(
            r#"{{"schemaVersion":1,"name":"owner-parker","centroid":[0.6,0.8],"modelSha256":"{}","createdAtUnixMs":123}}"#,
            "a".repeat(64)
        );
        fs::write(&path, json).unwrap();
        let loaded = load_owner_record(&path).unwrap().unwrap();
        assert!(loaded.capture_profile.is_none());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn capture_profile_serialises_in_camel_case_and_round_trips() {
        let directory = temporary_directory();
        let path = directory.join(OWNER_FILE);
        let mut record = test_record(&"a".repeat(64));
        record.capture_profile = capture_profile_for(Some(false));
        write_owner_record(&path, &record).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains(r#""captureProfile""#));
        assert!(text.contains(r#""schemaVersion""#));
        assert!(text.contains(r#""agc""#));
        let loaded = load_owner_record(&path).unwrap().unwrap();
        assert_eq!(
            loaded.capture_profile,
            Some(CaptureProfile {
                schema_version: CAPTURE_PROFILE_SCHEMA_VERSION,
                agc: false,
            })
        );
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn status_reports_capture_mismatch_only_when_both_settings_are_known() {
        let directory = temporary_directory();
        let state = test_state(&directory, None);
        assert!(!state.status_sync(Some(true)).unwrap().capture_mismatch);
        state
            .inner
            .lock()
            .unwrap()
            .owner_record
            .as_mut()
            .unwrap()
            .capture_profile = capture_profile_for(Some(false));
        assert!(state.status_sync(Some(true)).unwrap().capture_mismatch);
        assert!(!state.status_sync(Some(false)).unwrap().capture_mismatch);
        assert!(!state.status_sync(None).unwrap().capture_mismatch);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn capture_agc_header_accepts_true_false_absent_and_rejects_the_rest() {
        assert_eq!(parse_capture_agc_header(None).unwrap(), None);
        assert_eq!(parse_capture_agc_header(Some("true")).unwrap(), Some(true));
        assert_eq!(
            parse_capture_agc_header(Some("false")).unwrap(),
            Some(false)
        );
        assert!(parse_capture_agc_header(Some("1")).is_err());
        assert!(parse_capture_agc_header(Some("")).is_err());
        assert!(parse_capture_agc_header(Some("TRUE")).is_err());
    }
}
