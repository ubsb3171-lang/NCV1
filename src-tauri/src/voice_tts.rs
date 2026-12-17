//! Nova: src-tauri/src/voice_tts.rs
//! စာသား -> raw bytes: [u32 LE sample rate][u32 LE skipped အရေအတွက်][f32 LE PCM ...]

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use tauri::ipc::Response;
use tauri::path::BaseDirectory;
use tauri::{Manager, Runtime, State};

/// သုံးမယ့် voice (model ဘေးမှာ `<name>.json` ရှိရမယ်)
const MODEL: &str = "B_e20.onnx";
const MAX_CHARS: usize = 2000;

#[derive(Clone)]
pub struct TtsState {
    dir: PathBuf,
    engine: Arc<OnceLock<Result<Mutex<moe_tts::Tts>, String>>>,
    generation: Arc<AtomicU64>,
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

    pub(crate) fn cancel(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub(crate) fn synthesize_sync_cancellable(
        &self,
        text: &str,
        expected_gen: u64,
    ) -> Result<Option<moe_tts::Synthesis>, String> {
        if text.chars().count() > MAX_CHARS {
            return Err(format!("စာက {MAX_CHARS} လုံးထက် ရှည်နေပါတယ်"));
        }
        if self.generation.load(Ordering::Relaxed) != expected_gen {
            return Ok(None);
        }
        let engine = self.engine().as_ref().map_err(Clone::clone)?;
        let mut tts = engine.lock().map_err(|_| "TTS engine ပျက်နေပါတယ်")?;
        let generation = &self.generation;
        let result = tts.synthesize_cancellable(text, || {
            generation.load(Ordering::Relaxed) != expected_gen
        })?;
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
pub fn tts_cancel(state: State<'_, TtsState>) -> u64 {
    state.cancel()
}

#[tauri::command]
pub async fn tts_synthesize(text: String, state: State<'_, TtsState>) -> Result<Response, String> {
    if text.chars().count() > MAX_CHARS {
        return Err(format!("စာက {MAX_CHARS} လုံးထက် ရှည်နေပါတယ်"));
    }
    let state = state.inner().clone();
    let expected_gen = state.generation.load(Ordering::SeqCst);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let Some(result) = state.synthesize_sync_cancellable(&text, expected_gen)? else {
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
