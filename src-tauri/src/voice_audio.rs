//! Nova: src-tauri/src/voice_audio.rs
//! Native Rust audio capture + WebRTC AEC3 (`sonora`) + Silero VAD (`voice_vad`).
//! Captures at hardware rate via `cpal`, mixes/resamples to 16 kHz mono, runs 10 ms AEC3/NS/AGC
//! frames against optional TTS render reference audio, and emits 512-sample (32 ms) VAD frames.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use sonora::config::{EchoCanceller, GainController2, NoiseSuppression};
use sonora::{AudioProcessing, Config, StreamConfig};
use tauri::ipc::Channel;
use tauri::{Manager, Runtime, State};

use crate::voice_vad::VadState;

pub const TARGET_SAMPLE_RATE: u32 = 16_000;
/// 10 ms frame at 16 kHz required by `sonora::AudioProcessing`.
pub const AEC_FRAME_SAMPLES: usize = 160;
/// 32 ms frame at 16 kHz required by Silero VAD (`moe_vad::FRAME`).
pub const VAD_FRAME_SAMPLES: usize = moe_vad::FRAME;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeVadFrame {
    pub prob: f32,
    pub pcm: Vec<f32>,
}

/// Mix multi-channel audio down to mono and linearly resample to 16 kHz.
pub fn downsample_to_16k_mono(input: &[f32], channels: usize, input_rate: u32) -> Vec<f32> {
    if input.is_empty() || channels == 0 || input_rate == 0 {
        return Vec::new();
    }
    let mono: Vec<f32> = if channels == 1 {
        input.to_vec()
    } else {
        input
            .chunks_exact(channels)
            .map(|frame| frame.iter().sum::<f32>() / channels as f32)
            .collect()
    };
    if input_rate == TARGET_SAMPLE_RATE {
        return mono;
    }
    let out_len = ((mono.len() as u64 * TARGET_SAMPLE_RATE as u64) / input_rate as u64) as usize;
    if out_len == 0 {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(out_len);
    let ratio = input_rate as f64 / TARGET_SAMPLE_RATE as f64;
    for i in 0..out_len {
        let pos = i as f64 * ratio;
        let idx = pos.floor() as usize;
        let frac = (pos - idx as f64) as f32;
        let left = mono[idx.min(mono.len() - 1)];
        let right = mono[(idx + 1).min(mono.len() - 1)];
        out.push(left * (1.0 - frac) + right * frac);
    }
    out
}

/// Hardware-independent 16 kHz AEC3 + 512-sample VAD framing pipeline.
pub struct AecFramePipeline {
    apm: AudioProcessing,
    render_queue: VecDeque<f32>,
    capture_queue: Vec<f32>,
    vad_queue: Vec<f32>,
    out_scratch: [f32; AEC_FRAME_SAMPLES],
}

impl AecFramePipeline {
    pub fn new() -> Self {
        let config = Config {
            echo_canceller: Some(EchoCanceller::default()),
            noise_suppression: Some(NoiseSuppression::default()),
            gain_controller2: Some(GainController2::default()),
            ..Default::default()
        };
        let stream_cfg = StreamConfig::new(TARGET_SAMPLE_RATE, 1);
        let apm = AudioProcessing::builder()
            .config(config)
            .capture_config(stream_cfg)
            .render_config(stream_cfg)
            .build();
        Self {
            apm,
            render_queue: VecDeque::with_capacity(TARGET_SAMPLE_RATE as usize),
            capture_queue: Vec::with_capacity(AEC_FRAME_SAMPLES * 4),
            vad_queue: Vec::with_capacity(VAD_FRAME_SAMPLES * 2),
            out_scratch: [0.0; AEC_FRAME_SAMPLES],
        }
    }

    /// Push speaker reference audio (TTS) at arbitrary sample rate so AEC3 cancels speaker echo.
    pub fn push_render_reference(&mut self, samples: &[f32], sample_rate: u32) {
        let mono_16k = downsample_to_16k_mono(samples, 1, sample_rate);
        self.render_queue.extend(mono_16k);
        // Cap queued render reference to 2 seconds to avoid unbounded lag.
        let max_len = TARGET_SAMPLE_RATE as usize * 2;
        if self.render_queue.len() > max_len {
            let excess = self.render_queue.len() - max_len;
            self.render_queue.drain(..excess);
        }
    }

    /// Feed 16 kHz mono capture samples, run 10 ms AEC3 frames, and return ready 512-sample VAD frames.
    pub fn process_capture_16k(&mut self, mono_16k: &[f32]) -> Result<Vec<[f32; VAD_FRAME_SAMPLES]>, String> {
        self.capture_queue.extend_from_slice(mono_16k);
        let mut consumed = 0;
        let mut render_frame = [0.0f32; AEC_FRAME_SAMPLES];
        let mut render_out = [0.0f32; AEC_FRAME_SAMPLES];

        while self.capture_queue.len() - consumed >= AEC_FRAME_SAMPLES {
            if self.render_queue.len() >= AEC_FRAME_SAMPLES {
                for slot in &mut render_frame {
                    *slot = self.render_queue.pop_front().unwrap_or(0.0);
                }
                self.apm
                    .process_render_f32(&[&render_frame], &mut [&mut render_out])
                    .map_err(|e| format!("AEC render error: {e:?}"))?;
            }
            let cap_slice = &self.capture_queue[consumed..consumed + AEC_FRAME_SAMPLES];
            self.apm
                .process_capture_f32(&[cap_slice], &mut [&mut self.out_scratch])
                .map_err(|e| format!("AEC capture error: {e:?}"))?;
            self.vad_queue.extend_from_slice(&self.out_scratch);
            consumed += AEC_FRAME_SAMPLES;
        }
        if consumed > 0 {
            self.capture_queue.drain(..consumed);
        }

        let mut ready = Vec::new();
        let mut vad_consumed = 0;
        while self.vad_queue.len() - vad_consumed >= VAD_FRAME_SAMPLES {
            let mut frame = [0.0f32; VAD_FRAME_SAMPLES];
            frame.copy_from_slice(&self.vad_queue[vad_consumed..vad_consumed + VAD_FRAME_SAMPLES]);
            ready.push(frame);
            vad_consumed += VAD_FRAME_SAMPLES;
        }
        if vad_consumed > 0 {
            self.vad_queue.drain(..vad_consumed);
        }
        Ok(ready)
    }

    pub fn clear(&mut self) {
        self.render_queue.clear();
        self.capture_queue.clear();
        self.vad_queue.clear();
    }
}

struct ActiveCapture {
    stop_flag: Arc<AtomicBool>,
    // Kept alive until capture stops; dropped on the owning worker thread.
    join: Option<std::thread::JoinHandle<()>>,
}

#[derive(Clone)]
pub struct NativeAudioState {
    pipeline: Arc<Mutex<AecFramePipeline>>,
    active: Arc<Mutex<Option<ActiveCapture>>>,
}

impl NativeAudioState {
    pub fn new() -> Self {
        Self {
            pipeline: Arc::new(Mutex::new(AecFramePipeline::new())),
            active: Arc::new(Mutex::new(None)),
        }
    }
}

pub fn init<R: Runtime>(app: &tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    app.manage(NativeAudioState::new());
    Ok(())
}

#[tauri::command]
pub fn audio_native_available() -> bool {
    cpal::default_host().default_input_device().is_some()
}

#[tauri::command]
pub fn audio_native_push_render(
    samples: Vec<f32>,
    sample_rate: u32,
    state: State<'_, NativeAudioState>,
) -> Result<(), String> {
    let mut pipeline = state
        .pipeline
        .lock()
        .map_err(|_| "Native audio pipeline locked".to_string())?;
    pipeline.push_render_reference(&samples, sample_rate);
    Ok(())
}

#[tauri::command]
pub fn audio_native_stop(state: State<'_, NativeAudioState>) -> Result<(), String> {
    let mut guard = state
        .active
        .lock()
        .map_err(|_| "Native audio state locked".to_string())?;
    if let Some(mut active) = guard.take() {
        active.stop_flag.store(true, Ordering::SeqCst);
        if let Some(handle) = active.join.take() {
            let _ = handle.join();
        }
    }
    if let Ok(mut pipeline) = state.pipeline.lock() {
        pipeline.clear();
    }
    Ok(())
}

#[tauri::command]
pub fn audio_native_start(
    on_frame: Channel<NativeVadFrame>,
    audio_state: State<'_, NativeAudioState>,
    vad_state: State<'_, VadState>,
) -> Result<(), String> {
    audio_native_stop(audio_state.clone())?;
    vad_state.reset_sync()?;

    let stop_flag = Arc::new(AtomicBool::new(false));
    let thread_stop = stop_flag.clone();
    let pipeline = audio_state.pipeline.clone();
    let vad = vad_state.inner().clone();

    let (ready_tx, ready_rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
    let join = std::thread::Builder::new()
        .name("nova-native-audio".to_string())
        .spawn(move || {
            let host = cpal::default_host();
            let Some(device) = host.default_input_device() else {
                let _ = ready_tx.send(Err("No default audio input device".to_string()));
                return;
            };
            let default_cfg = match device.default_input_config() {
                Ok(cfg) => cfg,
                Err(e) => {
                    let _ = ready_tx.send(Err(format!("Default input config error: {e}")));
                    return;
                }
            };
            let channels = default_cfg.channels() as usize;
            let sample_rate = default_cfg.sample_rate();
            let config: cpal::StreamConfig = default_cfg.into();
            let cb_stop = thread_stop.clone();

            let stream = match device.build_input_stream(
                config,
                move |data: &[f32], _: &cpal::InputCallbackInfo| {
                    if cb_stop.load(Ordering::Relaxed) {
                        return;
                    }
                    let mono_16k = downsample_to_16k_mono(data, channels, sample_rate);
                    if mono_16k.is_empty() {
                        return;
                    }
                    let frames = {
                        let Ok(mut guard) = pipeline.lock() else {
                            return;
                        };
                        match guard.process_capture_16k(&mono_16k) {
                            Ok(f) => f,
                            Err(_) => return,
                        }
                    };
                    for frame in frames {
                        let Ok(probs) = vad.process_sync(&frame) else {
                            continue;
                        };
                        if let Some(&prob) = probs.first() {
                            let _ = on_frame.send(NativeVadFrame {
                                prob,
                                pcm: frame.to_vec(),
                            });
                        }
                    }
                },
                |err| eprintln!("Native audio capture error: {err}"),
                None,
            ) {
                Ok(s) => s,
                Err(e) => {
                    let _ = ready_tx.send(Err(format!("Failed to build input stream: {e}")));
                    return;
                }
            };

            if let Err(e) = stream.play() {
                let _ = ready_tx.send(Err(format!("Failed to start input stream: {e}")));
                return;
            }
            let _ = ready_tx.send(Ok(()));

            while !thread_stop.load(Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            drop(stream);
        })
        .map_err(|e| format!("Failed to spawn native audio thread: {e}"))?;

    match ready_rx.recv() {
        Ok(Ok(())) => {
            let mut guard = audio_state
                .active
                .lock()
                .map_err(|_| "Native audio state locked".to_string())?;
            *guard = Some(ActiveCapture {
                stop_flag,
                join: Some(join),
            });
            Ok(())
        }
        Ok(Err(err)) => {
            let _ = join.join();
            Err(err)
        }
        Err(_) => {
            let _ = join.join();
            Err("Native audio thread exited unexpectedly".to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downsamples_stereo_48k_to_mono_16k() {
        // 6 stereo frames at 48 kHz -> 2 mono samples at 16 kHz
        let input = vec![0.2, 0.4, 0.4, 0.6, 0.6, 0.8, 0.8, 1.0, 0.6, 0.8, 0.4, 0.6];
        let out = downsample_to_16k_mono(&input, 2, 48_000);
        assert_eq!(out.len(), 2);
        assert!((out[0] - 0.3).abs() < 1e-5);
        assert!((out[1] - 0.9).abs() < 1e-5);
    }

    #[test]
    fn aec_pipeline_processes_10ms_frames_into_512_sample_vad_frames() {
        let mut pipeline = AecFramePipeline::new();
        pipeline.push_render_reference(&vec![0.1; 2_205], 22_050);
        // 640 samples at 16 kHz = four 10 ms AEC frames -> yields one 512-sample VAD frame
        let first = pipeline.process_capture_16k(&vec![0.05; 640]).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].len(), VAD_FRAME_SAMPLES);
        // Another 480 samples (total 1120 -> 2 * 512 = 1024) yields second 512-sample VAD frame
        let second = pipeline.process_capture_16k(&vec![0.05; 480]).unwrap();
        assert_eq!(second.len(), 1);
    }
}
