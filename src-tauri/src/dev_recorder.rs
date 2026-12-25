use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex, OnceLock,
};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};

const SIZE_CAP: u64 = 500 * 1024 * 1024;
const CALL_BODY_CAP: usize = 4 * 1024 * 1024;
const EVENT_BODY_CAP: usize = 4 * 1024 * 1024;
static NEXT_NAME: AtomicU64 = AtomicU64::new(0);
static RECORDING_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

#[derive(serde::Serialize)]
pub struct DevRecStats {
    pub bytes: u64,
    pub files: u64,
}

pub fn f32_to_i16(value: f32) -> i16 {
    if !value.is_finite() {
        return 0;
    }
    (value.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

pub fn base_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(base.join("dev-recordings"))
}

fn utc_timestamp() -> (String, String) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let days = (secs / 86400) as i64;
    let sod = secs % 86400;
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    if month <= 2 {
        year += 1;
    }
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .subsec_millis();
    let hour = sod / 3600;
    let minute = (sod % 3600) / 60;
    let second = sod % 60;
    (
        format!("{year:04}{month:02}{day:02}"),
        format!(
            "{year:04}{month:02}{day:02}-{hour:02}{minute:02}{second:02}-{:03}",
            millis
        ),
    )
}

pub fn wav_header(pcm_len: u32) -> [u8; 44] {
    let mut h = [0u8; 44];
    h[0..4].copy_from_slice(b"RIFF");
    h[4..8].copy_from_slice(&(36 + pcm_len).to_le_bytes());
    h[8..12].copy_from_slice(b"WAVE");
    h[12..16].copy_from_slice(b"fmt ");
    h[16..20].copy_from_slice(&16u32.to_le_bytes());
    h[20..22].copy_from_slice(&1u16.to_le_bytes());
    h[22..24].copy_from_slice(&1u16.to_le_bytes());
    h[24..28].copy_from_slice(&16000u32.to_le_bytes());
    h[28..32].copy_from_slice(&64000u32.to_le_bytes());
    h[32..34].copy_from_slice(&2u16.to_le_bytes());
    h[34..36].copy_from_slice(&16u16.to_le_bytes());
    h[36..40].copy_from_slice(b"data");
    h[40..44].copy_from_slice(&pcm_len.to_le_bytes());
    h
}

fn dir_size(root: &Path) -> u64 {
    let mut size = 0;
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                size += dir_size(&entry.path());
            } else if let Ok(meta) = entry.metadata() {
                size += meta.len();
            }
        }
    }
    size
}

pub fn safe_child(base: &Path, name: &str) -> Option<PathBuf> {
    if name.is_empty() || name.contains(['/', '\\']) {
        return None;
    }
    if name.contains("..") {
        return None;
    }
    let path = base.join(name);
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        None
    } else {
        Some(path)
    }
}

fn percent_decode(input: &str) -> Result<String, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let pair = &input[i + 1..i + 3];
            let value =
                u8::from_str_radix(pair, 16).map_err(|_| "invalid percent-encoded metadata")?;
            out.push(value);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "metadata is not UTF-8".into())
}

fn save_owned(base: &Path, pcm: &[u8], metadata: &str) -> Result<String, String> {
    let _guard = RECORDING_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "recording lock unavailable")?;
    serde_json::from_str::<serde_json::Value>(metadata).map_err(|_| "metadata must be JSON")?;
    let (day, stamp) = utc_timestamp();
    let dir = base.join(day);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if dir_size(base) >= SIZE_CAP {
        return Err("500 MB recording size cap reached".into());
    }
    let sequence = NEXT_NAME.fetch_add(1, Ordering::Relaxed);
    let stem = format!("{stamp}-{sequence}");
    let kind = serde_json::from_str::<serde_json::Value>(metadata)
        .ok()
        .and_then(|v| v.get("kind").and_then(|k| k.as_str()).map(str::to_owned))
        .unwrap_or_else(|| "utterance".to_string());
    if kind == "call" {
        let wav_len = 0u64;
        let json_len = metadata.len() as u64;
        if dir_size(base) + wav_len + json_len > SIZE_CAP {
            return Err("500 MB recording size cap reached".into());
        }
        let path =
            safe_child(&dir, &format!("call-{stem}.json")).ok_or("invalid recording path")?;
        fs::write(path, metadata)
            .map_err(|e| e.to_string())
            .map(|_| {
                dir.join(format!("call-{stem}.json"))
                    .to_string_lossy()
                    .to_string()
            })
    } else {
        if !pcm.len().is_multiple_of(4) {
            return Err("PCM byte length must be multiple of 4".into());
        }
        let samples = pcm.len() / 4;
        if samples > 16000 * 30 {
            return Err("recording exceeds 30 seconds".into());
        }
        let wav_len = (samples * 2) as u64;
        let json_len = metadata.len() as u64;
        if dir_size(base) + wav_len + json_len > SIZE_CAP {
            return Err("500 MB recording size cap reached".into());
        }
        let wav_name = format!("utt-{stamp}-{sequence:03}.wav");
        let wav_path = safe_child(&dir, &wav_name).ok_or("invalid recording path")?;
        let mut wav = fs::File::create(&wav_path).map_err(|e| e.to_string())?;
        wav.write_all(&wav_header((samples * 2) as u32))
            .map_err(|e| e.to_string())?;
        for chunk in pcm.chunks_exact(4) {
            let value = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            wav.write_all(&f32_to_i16(value).to_le_bytes())
                .map_err(|e| e.to_string())?;
        }
        wav.flush().map_err(|e| e.to_string())?;
        fs::write(wav_path.with_extension("json"), metadata).map_err(|e| e.to_string())?;
        Ok(wav_path.to_string_lossy().to_string())
    }
}

fn validate_stem(stem: &str) -> Result<(), String> {
    if stem.is_empty()
        || stem.len() > 80
        || !stem
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err("invalid recording stem".into());
    }
    Ok(())
}

fn save_call_owned(base: &Path, stem: &str, body: &[u8]) -> Result<String, String> {
    if body.len() > CALL_BODY_CAP {
        return Err("call JSON exceeds 4 MB".into());
    }
    let value: serde_json::Value =
        serde_json::from_slice(body).map_err(|_| "call body must be valid JSON")?;
    if value.get("kind").and_then(|kind| kind.as_str()) != Some("call") {
        return Err("call body kind must be call".into());
    }
    validate_stem(stem)?;
    let _guard = RECORDING_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "recording lock unavailable")?;
    fs::create_dir_all(base).map_err(|e| e.to_string())?;
    if dir_size(base) + body.len() as u64 > SIZE_CAP {
        return Err("500 MB recording size cap reached".into());
    }
    let path = safe_child(base, &format!("call-{stem}.json")).ok_or("invalid recording path")?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| error.to_string())?;
    file.write_all(body).map_err(|error| error.to_string())?;
    file.flush().map_err(|error| error.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

fn append_events_owned(base: &Path, stem: &str, body: &[u8]) -> Result<String, String> {
    if body.is_empty() || body.len() > EVENT_BODY_CAP {
        return Err("event batch must be between 1 byte and 4 MB".into());
    }
    let text = std::str::from_utf8(body).map_err(|_| "event batch is not UTF-8")?;
    for line in text.lines() {
        let value: serde_json::Value =
            serde_json::from_str(line).map_err(|_| "event batch must be valid JSONL")?;
        if !value.get("t").is_some_and(serde_json::Value::is_number)
            || !value.get("name").is_some_and(serde_json::Value::is_string)
        {
            return Err("event must include numeric t and string name".into());
        }
    }
    validate_stem(stem)?;
    let _guard = RECORDING_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "recording lock unavailable")?;
    fs::create_dir_all(base).map_err(|e| e.to_string())?;
    let path =
        safe_child(base, &format!("events-{stem}.jsonl")).ok_or("invalid recording path")?;
    let existing_len = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
    if existing_len + body.len() as u64 > EVENT_BODY_CAP as u64 {
        return Err("event log exceeds 4 MB".into());
    }
    if dir_size(base) + body.len() as u64 > SIZE_CAP {
        return Err("500 MB recording size cap reached".into());
    }
    let mut file = OpenOptions::new()
        .append(true)
        .create(true)
        .open(&path)
        .map_err(|error| error.to_string())?;
    file.write_all(body).map_err(|error| error.to_string())?;
    file.flush().map_err(|error| error.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn dev_rec_save(request: Request<'_>, app: AppHandle) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw recorder bytes လိုပါတယ်".into());
    };
    let body = bytes.to_vec();
    let app_dir = base_dir(&app)?;
    let headers = request.headers();
    let kind = headers
        .get("x-dev-rec-kind")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("utterance");
    let metadata_header = request
        .headers()
        .get("x-dev-rec-metadata")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("{}");
    if metadata_header.len() > 8 * 1024 {
        return Err("metadata exceeds 8 KB".into());
    }
    let stem = headers
        .get("x-dev-rec-stem")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let base = app_dir;
    match kind {
        "call" => {
            let stem = stem.ok_or("call recording stem is required")?;
            tauri::async_runtime::spawn_blocking(move || save_call_owned(&base, &stem, &body))
                .await
                .map_err(|e| e.to_string())?
        }
        "events" => {
            let stem = stem.ok_or("event recording stem is required")?;
            tauri::async_runtime::spawn_blocking(move || append_events_owned(&base, &stem, &body))
                .await
                .map_err(|e| e.to_string())?
        }
        "utterance" => {
            let rate: u32 = headers
                .get("x-sample-rate")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse().ok())
                .unwrap_or(0);
            if rate != 16000 {
                return Err("sample rate must be 16000".into());
            }
            if body.len() % 4 != 0 {
                return Err("PCM byte length must be multiple of 4".into());
            }
            let samples = body.len() / 4;
            if samples > 16000 * 30 {
                return Err("recording exceeds 30 seconds".into());
            }
            let metadata_owned = percent_decode(metadata_header)?;
            tauri::async_runtime::spawn_blocking(move || {
                save_owned(&base, &body, &metadata_owned)
            })
            .await
            .map_err(|e| e.to_string())?
        }
        _ => Err("unsupported recorder kind".into()),
    }
}

#[tauri::command]
pub fn dev_rec_stats(app: AppHandle) -> Result<DevRecStats, String> {
    let base = base_dir(&app)?;
    let mut bytes = 0;
    let mut files = 0;
    fn walk(path: &Path, bytes: &mut u64, files: &mut u64) {
        if let Ok(entries) = fs::read_dir(path) {
            for entry in entries.flatten() {
                let Ok(file_type) = entry.file_type() else {
                    continue;
                };
                if file_type.is_symlink() {
                    continue;
                }
                if file_type.is_dir() {
                    walk(&entry.path(), bytes, files);
                } else if file_type.is_file() {
                    if let Ok(meta) = entry.metadata() {
                        *bytes += meta.len();
                        *files += 1;
                    }
                }
            }
        }
    }
    walk(&base, &mut bytes, &mut files);
    Ok(DevRecStats { bytes, files })
}

#[tauri::command]
pub fn dev_rec_open_dir(app: AppHandle) -> Result<(), String> {
    let dir = base_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    Command::new("open")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    Command::new("xdg-open")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn dev_rec_delete_all(app: AppHandle) -> Result<(), String> {
    let base = base_dir(&app)?;
    if base.ends_with("dev-recordings") {
        if base.is_symlink() {
            return Err("refusing symlink recording base".into());
        }
        match fs::remove_dir_all(&base) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    } else {
        Err("refusing unsafe recording base".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_fields_are_valid() {
        let h = wav_header(32000);
        assert_eq!(&h[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(h[40..44].try_into().unwrap()), 32000);
        assert_eq!(u32::from_le_bytes(h[24..28].try_into().unwrap()), 16000);
        assert_eq!(u16::from_le_bytes(h[34..36].try_into().unwrap()), 16);
    }

    #[test]
    fn f32_clips_and_converts() {
        assert_eq!(f32_to_i16(2.0), 32767);
        assert_eq!(f32_to_i16(-2.0), -32767);
        assert_eq!(f32_to_i16(f32::NAN), 0);
        assert_eq!(f32_to_i16(f32::INFINITY), 0);
        assert_eq!(f32_to_i16(f32::NEG_INFINITY), 0);
    }

    #[test]
    fn save_refuses_when_recording_directory_reaches_size_cap() {
        let temp = std::env::temp_dir().join(format!(
            "nova-size-cap-{}",
            NEXT_NAME.fetch_add(1, Ordering::Relaxed)
        ));
        let base = temp.join("dev-recordings");
        fs::create_dir_all(&base).unwrap();
        let oversized = fs::File::create(base.join("existing.bin")).unwrap();
        oversized.set_len(SIZE_CAP).unwrap();

        let result = save_owned(&base, &[0; 4], r#"{"kind":"utterance"}"#);

        assert!(result.is_err());
        assert_eq!(dir_size(&base), SIZE_CAP);
        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn safe_child_never_escapes() {
        let base = Path::new("C:/nova/dev-recordings");
        assert!(safe_child(base, "../secret.wav").is_none());
        assert!(safe_child(base, "utt.wav").is_some());
    }

    #[test]
    fn owned_save_writes_and_re_reads_wav() {
        let temp = std::env::temp_dir().join(format!(
            "nova-dev-recorder-test-{}",
            NEXT_NAME.fetch_add(1, Ordering::Relaxed)
        ));
        let base = temp.join("dev-recordings");
        let mut pcm = Vec::new();
        for value in [f32::NAN, f32::INFINITY, -f32::INFINITY, 2.0, -2.0, 0.5] {
            pcm.extend_from_slice(&value.to_le_bytes());
        }
        let meta = r#"{"kind":"utterance","tag":"Unknown","micDeviceId":"D:\\hostile","path":"../secret"}"#;
        let path = save_owned(&base, &pcm, meta).unwrap();
        let wav = fs::read(&path).unwrap();
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), 12);
        assert_eq!(i16::from_le_bytes([wav[44], wav[45]]), 0);
        assert_eq!(i16::from_le_bytes([wav[46], wav[47]]), 0);
        assert_eq!(i16::from_le_bytes([wav[48], wav[49]]), 0);
        assert_eq!(i16::from_le_bytes([wav[50], wav[51]]), 32767);
        assert_eq!(i16::from_le_bytes([wav[52], wav[53]]), -32767);
        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn hostile_metadata_rejected_or_kept_inside() {
        let temp = std::env::temp_dir().join(format!(
            "nova-hostile-{}",
            NEXT_NAME.fetch_add(1, Ordering::Relaxed)
        ));
        let base = temp.join("dev-recordings");
        let hostile =
            r#"{"kind":"utterance","file":"../evil.wav","mic":"C:\\evil","long":"xxxxxxxx"}"#;
        let saved_path = save_owned(&base, &[0u8; 4], hostile).unwrap();
        let canonical_base = fs::canonicalize(&base).unwrap();
        let canonical_saved = fs::canonicalize(saved_path).unwrap();
        assert!(canonical_saved.starts_with(&canonical_base));
        assert!(!temp.join("evil.wav").exists());
        assert!(!temp.join("evil.json").exists());
        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn call_timeline_body_is_saved_and_limited_separately_from_headers() {
        let temp = std::env::temp_dir().join(format!(
            "nova-call-json-{}",
            NEXT_NAME.fetch_add(1, Ordering::Relaxed)
        ));
        let base = temp.join("dev-recordings");
        let body = serde_json::json!({
            "kind": "call",
            "timeline": vec![serde_json::json!({"rmsDb": -50.0}); 600],
            "counters": {}
        })
        .to_string();

        let path = save_call_owned(&base, "call-safe_1", body.as_bytes()).unwrap();

        assert!(path.ends_with("call-call-safe_1.json"));
        let saved: serde_json::Value =
            serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert_eq!(saved["timeline"].as_array().unwrap().len(), 600);
        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn call_timeline_body_over_limit_is_rejected() {
        let temp = std::env::temp_dir().join(format!(
            "nova-call-json-cap-{}",
            NEXT_NAME.fetch_add(1, Ordering::Relaxed)
        ));
        let base = temp.join("dev-recordings");
        let body = format!(
            r#"{{"kind":"call","padding":"{}"}}"#,
            "x".repeat(CALL_BODY_CAP + 32)
        );

        let error = save_call_owned(&base, "call-safe", body.as_bytes()).unwrap_err();

        assert!(error.contains("4 MB"));
        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn call_and_event_stems_cannot_escape_recording_directory() {
        let temp = std::env::temp_dir().join(format!(
            "nova-call-stem-{}",
            NEXT_NAME.fetch_add(1, Ordering::Relaxed)
        ));
        let base = temp.join("dev-recordings");
        let body = br#"{"kind":"call","timeline":[]}"#;

        assert!(save_call_owned(&base, "..\\outside", body).is_err());
        assert!(append_events_owned(&base, "../outside", b"{\"t\":0,\"name\":\"phase\"}\n").is_err());
        assert!(!temp.join("outside.json").exists());
        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn event_batches_append_as_valid_jsonl_under_the_same_body_cap() {
        let temp = std::env::temp_dir().join(format!(
            "nova-call-events-{}",
            NEXT_NAME.fetch_add(1, Ordering::Relaxed)
        ));
        let base = temp.join("dev-recordings");

        let path = append_events_owned(&base, "call-safe", b"{\"t\":0,\"name\":\"phase\"}\n")
            .unwrap();
        append_events_owned(&base, "call-safe", b"{\"t\":1,\"name\":\"utterance\"}\n").unwrap();

        assert_eq!(
            fs::read_to_string(path).unwrap(),
            "{\"t\":0,\"name\":\"phase\"}\n{\"t\":1,\"name\":\"utterance\"}\n"
        );
        let _ = fs::remove_dir_all(&temp);
    }
}
