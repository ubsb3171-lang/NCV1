//! Nova: src-tauri/src/voice_vad.rs
//! frontend က mono float32 PCM (16 kHz, 512 ရဲ့ ဆတိုး samples) ကို raw bytes နဲ့ ပို့
//! -> frame တစ်ခုချင်းစီရဲ့ စကားသံ ဖြစ်နိုင်ခြေ (0..1) ပြန်ပေး (JSON array)

use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};

use tauri::ipc::{InvokeBody, Request};
use tauri::path::BaseDirectory;
use tauri::{Manager, Runtime, State};

/// တစ်ခါပို့ အများဆုံး ~1 s (16 kHz)
const MAX_SAMPLES: usize = 16_000;

#[derive(Clone)]
pub struct VadState {
    model: PathBuf,
    engine: Arc<OnceLock<Result<Mutex<moe_vad::Vad>, String>>>,
}

impl VadState {
    fn engine(&self) -> &Result<Mutex<moe_vad::Vad>, String> {
        self.engine.get_or_init(|| {
            let mut vad = moe_vad::Vad::load(&self.model)?;
            vad.process(&[0.0; moe_vad::FRAME])?; // warm-up
            vad.reset();
            Ok(Mutex::new(vad))
        })
    }

    pub(crate) fn process_sync(&self, samples: &[f32]) -> Result<Vec<f32>, String> {
        let engine = self.engine().as_ref().map_err(Clone::clone)?;
        let mut vad = engine.lock().map_err(|_| "VAD engine ပျက်နေပါတယ်")?;
        vad.process(samples)
    }

    pub(crate) fn reset_sync(&self) -> Result<(), String> {
        let engine = self.engine().as_ref().map_err(Clone::clone)?;
        engine
            .lock()
            .map_err(|_| "VAD engine ပျက်နေပါတယ်".to_string())?
            .reset();
        Ok(())
    }
}

/// app start မှာ background thread နဲ့ model load (UI မစောင့်ရ)
pub fn init<R: Runtime>(app: &tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    let state = VadState {
        model: app
            .path()
            .resolve("resources/vad/silero_vad.onnx", BaseDirectory::Resource)?,
        engine: Arc::default(),
    };
    let loader = state.clone();
    std::thread::spawn(move || {
        if let Err(e) = loader.engine() {
            eprintln!("VAD load error: {e}");
        }
    });
    app.manage(state);
    Ok(())
}

#[tauri::command]
pub async fn vad_process(
    request: Request<'_>,
    state: State<'_, VadState>,
) -> Result<Vec<f32>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw PCM bytes လိုပါတယ်".into());
    };
    if bytes.len() % 4 != 0 {
        return Err("PCM က float32 မဟုတ်ပါ".into());
    }
    let count = bytes.len() / 4;
    if count == 0 || count > MAX_SAMPLES || count % moe_vad::FRAME != 0 {
        return Err(format!(
            "samples {count} က {} ရဲ့ ဆတိုး (အများဆုံး {MAX_SAMPLES}) မဟုတ်ပါ",
            moe_vad::FRAME
        ));
    }
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();

    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let engine = state.engine().as_ref().map_err(Clone::clone)?;
        let mut vad = engine.lock().map_err(|_| "VAD engine ပျက်နေပါတယ်")?;
        vad.process(&samples)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// ခေါ်ဆိုမှုအသစ် / စကားပြောအသစ် မတိုင်ခင် LSTM state ကို သုတ်
#[tauri::command]
pub async fn vad_reset(state: State<'_, VadState>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let engine = state.engine().as_ref().map_err(Clone::clone)?;
        engine
            .lock()
            .map_err(|_| "VAD engine ပျက်နေပါတယ်".to_string())?
            .reset();
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
