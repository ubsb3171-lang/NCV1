use keyring::Entry;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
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
