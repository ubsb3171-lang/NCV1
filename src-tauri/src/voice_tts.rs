//! Nova: src-tauri/src/voice_tts.rs
//! စာသား -> raw bytes: [u32 LE sample rate][u32 LE skipped အရေအတွက်][f32 LE PCM ...]

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use tauri::ipc::Response;
use tauri::path::BaseDirectory;
use tauri::{Manager, Runtime, State};

/// သုံးမယ့် voice (model ဘေးမှာ `<name>.json` ရှိရမယ်)
const MODEL: &str = "B_e20.onnx";
const MAX_CHARS: usize = 2000;
const MAX_CANCELLED_KEYS: usize = 64;

#[derive(Clone)]
pub struct TtsState {
    dir: PathBuf,
    engine: Arc<OnceLock<Result<Mutex<moe_tts::Tts>, String>>>,
    generation: Arc<AtomicU64>,
    cancelled_keys: Arc<Mutex<VecDeque<String>>>,
}

impl TtsState {
    /// ပထမဆုံး ခေါ်သူက load လုပ်၊ ကျန်သူတွေက ပြီးအောင် စောင့်
    fn engine(&self) -> &Result<Mutex<moe_tts::Tts>, String> {
        self.engine.get_or_init(|| {
            let paths = moe_tts::Paths::flat(&self.dir, MODEL);
            let mut tts = moe_tts::Tts::load(&paths, false)?;
            tts.synthesize("မင်္ဂလာပါ")?; // warm-up
            Ok(Mutex::new(tts))
        })
    }

    pub(crate) fn cancel(&self, turn_key: Option<&str>) -> u64 {
        if let Some(key) = turn_key {
            if let Ok(mut keys) = self.cancelled_keys.lock() {
                if !keys.iter().any(|existing| existing == key) {
                    if keys.len() >= MAX_CANCELLED_KEYS {
                        keys.pop_front();
                    }
                    keys.push_back(key.to_string());
                }
            }
            return self.generation.load(Ordering::SeqCst);
        }
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub(crate) fn is_cancelled(&self, expected_gen: u64, turn_key: Option<&str>) -> bool {
        if self.generation.load(Ordering::Relaxed) != expected_gen {
            return true;
        }
        if let Some(key) = turn_key {
            if let Ok(keys) = self.cancelled_keys.lock() {
                return keys.iter().any(|existing| existing == key);
            }
        }
        false
    }

    pub(crate) fn synthesize_sync_cancellable(
        &self,
        text: &str,
        expected_gen: u64,
        turn_key: Option<&str>,
    ) -> Result<Option<moe_tts::Synthesis>, String> {
        if text.chars().count() > MAX_CHARS {
            return Err(format!("စာက {MAX_CHARS} လုံးထက် ရှည်နေပါတယ်"));
        }
        if self.is_cancelled(expected_gen, turn_key) {
            return Ok(None);
        }
        let engine = self.engine().as_ref().map_err(Clone::clone)?;
        let mut tts = engine.lock().map_err(|_| "TTS engine ပျက်နေပါတယ်")?;
        let result = tts.synthesize_cancellable(text, || self.is_cancelled(expected_gen, turn_key))?;
        if let Some(ref synth) = result {
            for piece in &synth.skipped {
                eprintln!("TTS skipped: {piece}");
            }
        }
        Ok(result)
    }
}

/// app start မှာ background thread နဲ့ model load (UI မစောင့်ရ)
pub fn init<R: Runtime>(app: &tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    let state = TtsState {
        dir: app
            .path()
            .resolve("resources/models/tts", BaseDirectory::Resource)?,
        engine: Arc::default(),
        generation: Arc::new(AtomicU64::new(0)),
        cancelled_keys: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_CANCELLED_KEYS))),
    };
    let loader = state.clone();
    std::thread::spawn(move || {
        if let Err(e) = loader.engine() {
            eprintln!("TTS load error: {e}");
        }
    });
    app.manage(state);
    Ok(())
}

#[tauri::command]
pub fn tts_cancel(turn_key: Option<String>, state: State<'_, TtsState>) -> u64 {
    state.cancel(turn_key.as_deref())
}

#[tauri::command]
pub async fn tts_synthesize(
    text: String,
    turn_key: Option<String>,
    state: State<'_, TtsState>,
) -> Result<Response, String> {
    if text.chars().count() > MAX_CHARS {
        return Err(format!("စာက {MAX_CHARS} လုံးထက် ရှည်နေပါတယ်"));
    }
    let state = state.inner().clone();
    let expected_gen = state.generation.load(Ordering::SeqCst);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let Some(result) = state.synthesize_sync_cancellable(&text, expected_gen, turn_key.as_deref())?
        else {
            let mut cancelled = Vec::with_capacity(8);
            cancelled.extend(22_050u32.to_le_bytes());
            cancelled.extend(0u32.to_le_bytes());
            return Ok::<_, String>(cancelled);
        };
        let mut bytes = Vec::with_capacity(8 + result.samples.len() * 4);
        bytes.extend(result.sample_rate.to_le_bytes());
        bytes.extend((result.skipped.len() as u32).to_le_bytes());
        bytes.extend(result.samples.iter().flat_map(|v| v.to_le_bytes()));
        Ok::<_, String>(bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turn_key_cancel_only_cancels_matching_turn() {
        let state = TtsState {
            dir: PathBuf::new(),
            engine: Arc::default(),
            generation: Arc::new(AtomicU64::new(0)),
            cancelled_keys: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_CANCELLED_KEYS))),
        };
        let gen = state.generation.load(Ordering::SeqCst);
        assert!(!state.is_cancelled(gen, Some("s1:1")));
        assert!(!state.is_cancelled(gen, Some("s1:2")));

        state.cancel(Some("s1:1"));
        assert!(state.is_cancelled(gen, Some("s1:1")));
        assert!(!state.is_cancelled(gen, Some("s1:2")));

        // Legacy global cancel (None) cancels everything started before it.
        state.cancel(None);
        assert!(state.is_cancelled(gen, Some("s1:2")));
    }
}
