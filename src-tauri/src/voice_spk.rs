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
    profiles::{EnrollmentClip, PitchBand, ProfileLabel, Profiles, SAMPLE_RATE},
};
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, Runtime, State};

const MODEL_DIRECTORY: &str = "models/spk";
const OWNER_DIRECTORY: &str = "speaker";
const OWNER_FILE: &str = "owner.json";
const MAX_HEADER_BYTES: usize = 8 * 1024;
const MAX_PCM_BYTES: usize = MAX_INPUT_SAMPLES * std::mem::size_of::<f32>();
const MINIMUM_ENROLLMENT_LEVEL_DBFS: f32 = -55.0;
const OWNER_SCHEMA_VERSION: u32 = 1;
static NEXT_TEMP_FILE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone)]
pub struct SpeakerState {
    model_directory: PathBuf,
    model_override: Option<PathBuf>,
    owner_path: PathBuf,
    inner: Arc<Mutex<SpeakerInner>>,
}

struct SpeakerInner {
    embedder: Option<SpeakerEmbedder>,
    loaded_model_path: Option<PathBuf>,
    profiles: Profiles,
    owner_record: Option<OwnerProfileRecord>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct OwnerProfileRecord {
    schema_version: u32,
    name: String,
    centroid: Vec<f32>,
    model_sha256: String,
    created_at_unix_ms: u128,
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
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassificationResponse {
    label: &'static str,
    id: Option<String>,
    sim: Option<f32>,
    pitch_band: Option<&'static str>,
    f0_hz: Option<f32>,
    latency_ms: f64,
}

pub fn init<R: Runtime>(app: &tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    let app_data = app.path().app_data_dir()?;
    let owner_path = app_data.join(OWNER_DIRECTORY).join(OWNER_FILE);
    let model_directory = app_data.join(MODEL_DIRECTORY);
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
        Some(record) => match profiles.restore_owner(&record.name, record.centroid.clone()) {
            Ok(()) => Some(record),
            Err(error) => {
                log::error!("Ignoring invalid speaker owner profile: {error}");
                None
            }
        },
        None => None,
    };

    app.manage(SpeakerState {
        model_directory,
        model_override,
        owner_path,
        inner: Arc::new(Mutex::new(SpeakerInner {
            embedder: None,
            loaded_model_path: None,
            profiles,
            owner_record,
        })),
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
        if !self.model_directory.is_dir() {
            return Ok(None);
        }
        selected_model_path(&self.model_directory)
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

    fn status_sync(&self) -> Result<SpeakerStatus, String> {
        let model_path = match self.resolve_model_path() {
            Ok(path) => path,
            Err(error) => {
                log::error!("Speaker model is unavailable: {error}");
                None
            }
        };
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        let mut hash = model_path
            .as_deref()
            .and_then(|path| match model_sha256(path) {
                Ok(hash) => Some(hash),
                Err(error) => {
                    log::error!("Could not inspect speaker model: {error}");
                    None
                }
            });
        let model_installed = match self.ensure_embedder(&mut inner, model_path.as_deref()) {
            Ok(embedder) => {
                hash = Some(embedder.model_sha256().to_owned());
                true
            }
            Err(error) => {
                if model_path.is_some() {
                    log::error!("Speaker model is unavailable: {error}");
                }
                false
            }
        };
        let owner_record = inner.owner_record.as_ref();
        let needs_reenroll =
            owner_record.is_some_and(|owner| owner_needs_reenroll(owner, hash.as_deref()));
        Ok(SpeakerStatus {
            model_installed,
            model_sha256: hash,
            owner_enrolled: owner_record.is_some(),
            owner_name: owner_record.map(|owner| owner.name.clone()),
            needs_reenroll,
        })
    }

    fn enroll_sync(
        &self,
        name: &str,
        metadata: &[EnrollmentClipMetadata],
        bytes: &[u8],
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
        let embedding = self
            .ensure_embedder(&mut inner, model_path.as_deref())?
            .embed(samples)?;
        let pitch = inner.profiles.pitch_band(samples);
        let level_dbfs = rms_dbfs(samples);
        let classified = inner.profiles.classify(&embedding, voiced_ms, level_dbfs);
        let (label, id, sim) = match classified {
            ProfileLabel::Owner { similarity } => (
                "Owner",
                inner.profiles.owner_name().map(str::to_owned),
                Some(similarity),
            ),
            ProfileLabel::Other { id, similarity } => ("Other", Some(id), Some(similarity)),
            ProfileLabel::Unknown { .. } => ("Unknown", None, None),
        };
        let (pitch_band, f0_hz) = match pitch {
            Some(pitch) => (Some(pitch_band_name(pitch.band)), Some(pitch.f0_median_hz)),
            None => (None, None),
        };
        Ok(ClassificationResponse {
            label,
            id,
            sim,
            pitch_band,
            f0_hz,
            latency_ms: started.elapsed().as_secs_f64() * 1000.0,
        })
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
pub async fn spk_status(state: State<'_, SpeakerState>) -> Result<SpeakerStatus, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.status_sync())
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
    let body = bytes.to_vec();
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.enroll_sync(&name, &metadata, &body))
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
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.classify_sync(&samples, voiced_ms))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spk_reset_call(state: State<'_, SpeakerState>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let model_path = state.resolve_model_path()?;
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        state.ensure_embedder(&mut inner, model_path.as_deref())?;
        inner.profiles.reset_call();
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spk_delete_owner(state: State<'_, SpeakerState>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        let model_path = state.resolve_model_path()?;
        state.ensure_embedder(&mut inner, model_path.as_deref())?;
        match fs::remove_file(&state.owner_path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("could not delete owner profile: {error}")),
        }
        inner.profiles = Profiles::with_defaults();
        inner.owner_record = None;
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spk_unload(state: State<'_, SpeakerState>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "speaker state is unavailable".to_owned())?;
        let model_path = state.resolve_model_path()?;
        state.ensure_embedder(&mut inner, model_path.as_deref())?;
        inner.embedder = None;
        inner.loaded_model_path = None;
        Ok(())
    })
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
        }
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
            model_override: None,
            owner_path: directory.join(OWNER_DIRECTORY).join(OWNER_FILE),
            inner: Arc::new(Mutex::new(SpeakerInner {
                embedder: None,
                loaded_model_path: None,
                profiles: Profiles::with_defaults(),
                owner_record: None,
            })),
        };
        let status = state.status_sync().unwrap();
        assert!(!status.model_installed);
        assert!(status.model_sha256.is_none());
        assert!(!status.owner_enrolled);
        assert!(!status.needs_reenroll);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn command_response_json_does_not_expose_embedding_arrays() {
        let response = ClassificationResponse {
            label: "Owner",
            id: Some("owner-parker".into()),
            sim: Some(0.95),
            pitch_band: Some("Mid"),
            f0_hz: Some(150.0),
            latency_ms: 2.5,
        };
        let json = serde_json::to_value(response).unwrap();
        assert_eq!(json.as_object().unwrap().len(), 6);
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
                "pitchBand": null,
                "f0Hz": null,
                "latencyMs": 0.0
            })
        );
    }
}
