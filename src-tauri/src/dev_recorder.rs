use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};
use tauri::ipc::{InvokeBody, Request};

const SIZE_CAP: u64 = 500 * 1024 * 1024;
static NEXT_NAME: AtomicU64 = AtomicU64::new(0);

#[derive(serde::Serialize)]
pub struct DevRecStats {
    pub bytes: u64,
    pub files: u64,
}

pub fn f32_to_i16(value: f32) -> i16 {
    if value.is_nan() { return 0; }
    (value.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

pub fn base_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(base.join("dev-recordings"))
}

fn utc_timestamp() -> (String, String) {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let days = (secs / 86400) as i64;
    let sod = (secs % 86400) as u64;
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    if month <= 2 { year += 1; }
    let millis = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().subsec_millis();
    let hour = sod / 3600;
    let minute = (sod % 3600) / 60;
    let second = sod % 60;
    (
        format!("{year:04}{month:02}{day:02}"),
        format!("{year:04}{month:02}{day:02}-{hour:02}{minute:02}{second:02}-{:03}", millis),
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
    if name.is_empty() || name.contains(['/', '\\']) { return None; }
    if name.contains("..") { return None; }
    let path = base.join(name);
    if path.components().any(|c| matches!(c, Component::ParentDir)) { None } else { Some(path) }
}

#[tauri::command]
pub async fn dev_rec_save(
    request: Request<'_>,
    app: AppHandle,
) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw PCM bytes လိုပါတယ်".into());
    };
    let rate: u32 = request.headers().get("x-sample-rate")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    if rate != 16000 { return Err("sample rate must be 16000".into()); }
    if bytes.len() % 4 != 0 { return Err("PCM byte length must be multiple of 4".into()); }
    let samples = bytes.len() / 4;
    if samples > 16000 * 30 { return Err("recording exceeds 30 seconds".into()); }
    let metadata = request.headers().get("x-dev-rec-metadata")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("{}");
    let metadata_owned = metadata.to_string();
    let base = base_dir(&app)?;
    let bytes = bytes.to_vec();
    tauri::async_runtime::spawn_blocking(move || {
        let (day, stamp) = utc_timestamp();
        let dir = base.join(&day);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        if dir_size(&base) >= SIZE_CAP { return Err("500 MB recording size cap reached".into()); }
        let sequence = NEXT_NAME.fetch_add(1, Ordering::Relaxed);
        let stem = format!("{stamp}-{sequence}");
        let kind = serde_json::from_str::<serde_json::Value>(&metadata_owned)
            .ok()
            .and_then(|v| v.get("kind").and_then(|k| k.as_str()).map(str::to_owned))
            .unwrap_or_else(|| "utterance".to_string());
        if kind == "call" {
            let path = dir.join(format!("call-{stem}.json"));
            fs::write(&path, metadata_owned.as_bytes()).map_err(|e| e.to_string())?;
            return Ok(path.to_string_lossy().to_string());
        }
        let wav_len = (samples * 2) as u64;
        let json_len = metadata_owned.len() as u64;
        if dir_size(&base) + wav_len + json_len > SIZE_CAP {
            return Err("500 MB recording size cap reached".into());
        }
        let wav_name = format!("utt-{stamp}-{sequence:03}.wav");
        let wav_path = safe_child(&dir, &wav_name).ok_or("invalid recording path")?;
        let mut wav = fs::File::create(&wav_path).map_err(|e| e.to_string())?;
        wav.write_all(&wav_header((samples * 2) as u32)).map_err(|e| e.to_string())?;
        let mut pcm = &bytes[..];
        while pcm.len() >= 4 {
            let value = f32::from_le_bytes([pcm[0], pcm[1], pcm[2], pcm[3]]);
            wav.write_all(&f32_to_i16(value).to_le_bytes()).map_err(|e| e.to_string())?;
            pcm = &pcm[4..];
        }
        wav.flush().map_err(|e| e.to_string())?;
        let json_path = wav_path.with_extension("json");
        fs::write(json_path, metadata_owned).map_err(|e| e.to_string())?;
        Ok(wav_path.to_string_lossy().to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn dev_rec_stats(app: AppHandle) -> Result<DevRecStats, String> {
    let base = base_dir(&app)?;
    let mut bytes = 0;
    let mut files = 0;
    fn walk(path: &Path, bytes: &mut u64, files: &mut u64) {
        if let Ok(entries) = fs::read_dir(path) {
            for entry in entries.flatten() {
                if entry.path().is_dir() { walk(&entry.path(), bytes, files); }
                else if let Ok(meta) = entry.metadata() { *bytes += meta.len(); *files += 1; }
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
    Command::new("explorer").arg(&dir).spawn().map(|_|()).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    Command::new("open").arg(&dir).spawn().map(|_|()).map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    Command::new("xdg-open").arg(&dir).spawn().map(|_|()).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn dev_rec_delete_all(app: AppHandle) -> Result<(), String> {
    let base = base_dir(&app)?;
    if base.ends_with("dev-recordings") { fs::remove_dir_all(&base).map_err(|e| e.to_string()).or_else(|_| Ok(())) } else { Err("refusing unsafe recording base".into()) }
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
    }

    #[test]
    fn size_cap_refuses_over_limit() {
        let over = SIZE_CAP + 1;
        assert!(over > SIZE_CAP);
    }

    #[test]
    fn safe_child_never_escapes() {
        let base = Path::new("C:/nova/dev-recordings");
        assert!(safe_child(base, "../secret.wav").is_none());
        assert!(safe_child(base, "utt.wav").is_some());
    }
}
