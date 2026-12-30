use keyring::Entry;
use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

mod dev_recorder;
mod gemini;
mod voice_audio;
mod voice_spk;
mod voice_stt;
mod voice_tts;
mod voice_vad;

#[cfg(all(
    feature = "gesture-web-tab-spike",
    any(target_os = "windows", target_os = "macos", target_os = "linux")
))]
mod gesture_web_tab;

const KEYRING_SERVICE: &str = "nova-ai";
const KEYRING_USER: &str = "gemini-api-key";
const MAX_ERROR_LOG_BYTES: u128 = 256 * 1024;
const MAX_RECENT_ERROR_LINES: usize = 200;

pub(crate) fn read_api_key_from_keyring() -> Result<Option<String>, String> {
    let entry = Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn save_api_key(key: String) -> Result<(), String> {
    let entry = Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    entry.set_password(key.trim()).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_api_key() -> Result<Option<String>, String> {
    read_api_key_from_keyring()
}

#[tauri::command]
fn delete_api_key() -> Result<(), String> {
    let entry = Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn safe_error_event(message: &str) -> Option<(&str, &str)> {
    let (code, module) = message.split_once('|')?;
    if message.matches('|').count() != 1 {
        return None;
    }

    match (code, module) {
        ("E_FRONTEND_ERROR", "app")
        | ("E_UNCAUGHT_EXCEPTION", "window")
        | ("E_UNHANDLED_REJECTION", "window") => Some((code, module)),
        _ => None,
    }
}

fn format_safe_error_line(message: &str, now: SystemTime) -> Option<String> {
    let (code, module) = safe_error_event(message)?;
    let timestamp = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    Some(format!(
        "{}.{:03} {code} {module}",
        timestamp.as_secs(),
        timestamp.subsec_millis()
    ))
}

fn is_safe_error_log_line(line: &str) -> bool {
    let mut parts = line.split_whitespace();
    let Some(timestamp) = parts.next() else {
        return false;
    };
    let Some(code) = parts.next() else {
        return false;
    };
    let Some(module) = parts.next() else {
        return false;
    };
    if parts.next().is_some() {
        return false;
    }

    let Some((seconds, millis)) = timestamp.split_once('.') else {
        return false;
    };
    if seconds.is_empty()
        || !seconds.bytes().all(|byte| byte.is_ascii_digit())
        || millis.len() != 3
        || !millis.bytes().all(|byte| byte.is_ascii_digit())
    {
        return false;
    }

    safe_error_event(&format!("{code}|{module}")).is_some()
}

fn recent_safe_error_lines(contents: &str) -> Vec<String> {
    let lines: Vec<String> = contents
        .lines()
        .filter(|line| is_safe_error_log_line(line))
        .map(str::to_owned)
        .collect();
    let skip = lines.len().saturating_sub(MAX_RECENT_ERROR_LINES);
    lines.into_iter().skip(skip).collect()
}

#[tauri::command]
fn get_recent_error_logs(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let path = app
        .path()
        .app_log_dir()
        .map_err(|_| "Unable to locate the local error log".to_string())?
        .join("nova_errors.log");
    let contents = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err("Unable to read the local error log".to_string()),
    };

    Ok(recent_safe_error_lines(&contents))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Error)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .max_file_size(MAX_ERROR_LOG_BYTES)
                .clear_targets()
                .target(
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("nova_errors".into()),
                    })
                    .filter(|metadata| {
                        metadata
                            .target()
                            .starts_with(tauri_plugin_log::WEBVIEW_TARGET)
                    }),
                )
                .filter(|metadata| {
                    metadata
                        .target()
                        .starts_with(tauri_plugin_log::WEBVIEW_TARGET)
                })
                .format(|out, message, _record| {
                    if let Some(line) =
                        format_safe_error_line(&message.to_string(), SystemTime::now())
                    {
                        out.finish(format_args!("{line}"));
                    }
                })
                .build(),
        )
        .setup(|app| {
            voice_stt::init(app)?;
            voice_tts::init(app)?;
            voice_vad::init(app)?;
            voice_spk::init(app)?;
            voice_audio::init(app)?;
            Ok(())
        });

    #[cfg(all(
        feature = "gesture-web-tab-spike",
        any(target_os = "windows", target_os = "macos", target_os = "linux")
    ))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        save_api_key,
        get_api_key,
        delete_api_key,
        get_recent_error_logs,
        gemini::gemini_test_api_key,
        gemini::gemini_generate_content,
        gemini::gemini_generate_content_stream,
        gemini::gemini_generate_content_stream_with_thoughts,
        gesture_web_tab::open_gesture_web_tab,
        gesture_web_tab::send_gesture_web_tab_input,
        gesture_web_tab::close_gesture_web_tab,
        voice_stt::stt_transcribe,
        voice_tts::tts_synthesize,
        voice_tts::tts_cancel,
        voice_vad::vad_process,
        voice_vad::vad_reset,
        voice_spk::spk_status,
        voice_spk::spk_enroll,
        voice_spk::spk_classify,
        voice_spk::spk_reset_call,
        voice_spk::spk_delete_owner,
        voice_spk::spk_unload,
        voice_audio::audio_native_available,
        voice_audio::audio_native_start,
        voice_audio::audio_native_stop,
        voice_audio::audio_native_push_render,
        dev_recorder::dev_rec_save,
        dev_recorder::dev_rec_stats,
        dev_recorder::dev_rec_open_dir,
        dev_recorder::dev_rec_delete_all
    ]);

    #[cfg(not(all(
        feature = "gesture-web-tab-spike",
        any(target_os = "windows", target_os = "macos", target_os = "linux")
    )))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        save_api_key,
        get_api_key,
        delete_api_key,
        get_recent_error_logs,
        gemini::gemini_test_api_key,
        gemini::gemini_generate_content,
        gemini::gemini_generate_content_stream,
        gemini::gemini_generate_content_stream_with_thoughts,
        voice_stt::stt_transcribe,
        voice_tts::tts_synthesize,
        voice_tts::tts_cancel,
        voice_vad::vad_process,
        voice_vad::vad_reset,
        voice_spk::spk_status,
        voice_spk::spk_enroll,
        voice_spk::spk_classify,
        voice_spk::spk_reset_call,
        voice_spk::spk_delete_owner,
        voice_spk::spk_unload,
        voice_audio::audio_native_available,
        voice_audio::audio_native_start,
        voice_audio::audio_native_stop,
        voice_audio::audio_native_push_render,
        dev_recorder::dev_rec_save,
        dev_recorder::dev_rec_stats,
        dev_recorder::dev_rec_open_dir,
        dev_recorder::dev_rec_delete_all
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{format_safe_error_line, is_safe_error_log_line, recent_safe_error_lines};
    use std::time::{Duration, UNIX_EPOCH};

    #[test]
    fn formatted_error_logs_only_contain_allowlisted_code_time_and_module() {
        let line = format_safe_error_line(
            "E_UNCAUGHT_EXCEPTION|window",
            UNIX_EPOCH + Duration::from_millis(12_345),
        )
        .unwrap();

        assert_eq!(line, "12.345 E_UNCAUGHT_EXCEPTION window");
        assert!(is_safe_error_log_line(&line));
    }

    #[test]
    fn rejects_messages_with_error_details_or_unapproved_events() {
        assert!(format_safe_error_line(
            "E_FRONTEND_ERROR|app|private transcript",
            UNIX_EPOCH
        )
        .is_none());
        assert!(format_safe_error_line("raw API key is invalid", UNIX_EPOCH).is_none());
        assert!(!is_safe_error_log_line(
            "12.345 E_FRONTEND_ERROR app private transcript"
        ));
    }

    #[test]
    fn returns_at_most_the_most_recent_two_hundred_safe_lines() {
        let contents = (0..205)
            .map(|second| format!("{second}.000 E_FRONTEND_ERROR app"))
            .collect::<Vec<_>>()
            .join("\n");
        let lines = recent_safe_error_lines(&contents);

        assert_eq!(lines.len(), 200);
        assert_eq!(lines.first().map(String::as_str), Some("5.000 E_FRONTEND_ERROR app"));
        assert_eq!(
            lines.last().map(String::as_str),
            Some("204.000 E_FRONTEND_ERROR app")
        );
    }
}
