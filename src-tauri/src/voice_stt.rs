//! Nova: src-tauri/src/voice_stt.rs
//! frontend က mono float32 PCM ကို raw bytes နဲ့ ပို့ -> စာသား ပြန်ပေး

use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};

use tauri::ipc::{InvokeBody, Request};
use tauri::path::BaseDirectory;
use tauri::{Manager, Runtime, State};

const MAX_SECONDS: usize = 20;

#[derive(Clone)]
pub struct SttState {
    dir: PathBuf,
    engine: Arc<OnceLock<Result<Mutex<moe_stt::Stt>, String>>>,
}

impl SttState {
    /// ပထမဆုံး ခေါ်သူက load လုပ်၊ ကျန်သူတွေက ပြီးအောင် စောင့်
    fn engine(&self) -> &Result<Mutex<moe_stt::Stt>, String> {
        self.engine.get_or_init(|| {
            let mut stt = moe_stt::Stt::load(&self.dir)?;
            stt.transcribe(&[0.0; 16_000], 16_000)?; // warm-up
            Ok(Mutex::new(stt))
        })
    }
}

/// app start မှာ background thread နဲ့ model load (UI မစောင့်ရ)
pub fn init<R: Runtime>(app: &tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    let state = SttState {
        dir: app
            .path()
            .resolve("resources/models/stt", BaseDirectory::Resource)?,
        engine: Arc::default(),
    };
    let loader = state.clone();
    std::thread::spawn(move || {
        if let Err(e) = loader.engine() {
            eprintln!("STT load error: {e}");
        }
    });
    app.manage(state);
    Ok(())
}

#[tauri::command]
pub async fn stt_transcribe(
    request: Request<'_>,
    state: State<'_, SttState>,
) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw PCM bytes လိုပါတယ်".into());
    };
    let rate: u32 = request
        .headers()
        .get("x-sample-rate")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or("x-sample-rate header လိုပါတယ်")?;
    if bytes.len() % 4 != 0 {
        return Err("PCM က float32 မဟုတ်ပါ".into());
    }
    let count = bytes.len() / 4;
    if count > rate as usize * MAX_SECONDS {
        return Err(format!("audio က {MAX_SECONDS} စက္ကန့်ထက် ရှည်နေပါတယ်"));
    }
    if count < rate as usize / 10 {
        return Ok(String::new()); // 0.1 s အောက်
    }
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();

    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let engine = state.engine().as_ref().map_err(Clone::clone)?;
        let mut stt = engine.lock().map_err(|_| "STT engine ပျက်နေပါတယ်")?;
        stt.transcribe(&samples, rate).map(|t| t.text)
    })
    .await
    .map_err(|e| e.to_string())?
}
