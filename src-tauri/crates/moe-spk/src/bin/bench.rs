use std::{
    env,
    path::{Path, PathBuf},
    time::Instant,
};

use moe_spk::embedder::{selected_model_path, EmbeddingTiming, SpeakerEmbedder};

const RUNS: usize = 3;
const WARMUPS: usize = 5;
const MEASUREMENTS: usize = 50;
const THREAD_COUNTS: [usize; 2] = [1, 2];
const LENGTH_SECONDS: [usize; 3] = [2, 4, 8];

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let argument = env::args_os().nth(1).map(PathBuf::from);
    let model_path = argument
        .or_else(|| env::var_os("MOE_SPK_MODEL").map(PathBuf::from))
        .ok_or("provide a model file or directory, or set MOE_SPK_MODEL")?;
    let model_path = resolve_model_path(&model_path)?;

    println!(
        "model SHA-256: {}",
        moe_spk::embedder::model_sha256(&model_path)?
    );
    println!(
        "runs={RUNS}, warmups={WARMUPS}, measurements={MEASUREMENTS}, threads={THREAD_COUNTS:?}"
    );
    println!("threads | run | load ms | rss before | rss after load | rss increase | rss after runs | rss after unload");

    for threads in THREAD_COUNTS {
        for run_index in 1..=RUNS {
            let rss_before = process_rss_bytes();
            let load_started = Instant::now();
            let mut embedder = SpeakerEmbedder::load_with_threads(&model_path, threads)?;
            let load_ms = load_started.elapsed().as_secs_f64() * 1000.0;
            let rss_after_load = process_rss_bytes();
            println!(
                "{threads} | {run_index} | {load_ms:.2} | {} | {} | {} | -- | --",
                format_rss(rss_before),
                format_rss(rss_after_load),
                format_rss_delta(rss_before, rss_after_load),
            );

            println!("seconds | fbank p50/p95 ms | inference p50/p95 ms | total p50/p95 ms");
            for seconds in LENGTH_SECONDS {
                let samples = voiced_samples(seconds);
                for _ in 0..WARMUPS {
                    embedder.embed_timed(&samples)?;
                }
                let mut timings = Vec::with_capacity(MEASUREMENTS);
                for _ in 0..MEASUREMENTS {
                    timings.push(embedder.embed_timed(&samples)?.timing);
                }
                print_latency(seconds, &timings);
            }

            let rss_after_runs = process_rss_bytes();
            embedder.unload();
            let rss_after_unload = process_rss_bytes();
            println!(
                "{threads} | {run_index} | -- | -- | -- | -- | {} | {}",
                format_rss(rss_after_runs),
                format_rss(rss_after_unload),
            );
        }
    }
    Ok(())
}

fn print_latency(seconds: usize, timings: &[EmbeddingTiming]) {
    let mut fbank = timings
        .iter()
        .map(|timing| timing.fbank_ms)
        .collect::<Vec<_>>();
    let mut inference = timings
        .iter()
        .map(|timing| timing.inference_ms)
        .collect::<Vec<_>>();
    let mut total = timings
        .iter()
        .map(|timing| timing.total_ms)
        .collect::<Vec<_>>();
    fbank.sort_by(f64::total_cmp);
    inference.sort_by(f64::total_cmp);
    total.sort_by(f64::total_cmp);
    println!(
        "{seconds}s | {:.2}/{:.2} | {:.2}/{:.2} | {:.2}/{:.2}",
        percentile(&fbank, 0.50),
        percentile(&fbank, 0.95),
        percentile(&inference, 0.50),
        percentile(&inference, 0.95),
        percentile(&total, 0.50),
        percentile(&total, 0.95),
    );
}

fn resolve_model_path(path: &Path) -> Result<PathBuf, String> {
    if path.is_file() {
        return Ok(path.to_path_buf());
    }
    selected_model_path(path)?.ok_or_else(|| {
        format!(
            "speaker model not found in {}; place an ONNX file there",
            path.display()
        )
    })
}

fn voiced_samples(seconds: usize) -> Vec<f32> {
    let length = seconds * 16_000;
    (0..length)
        .map(|index| {
            let time = index as f32 / 16_000.0;
            let envelope = 0.55 + 0.45 * (2.0 * std::f32::consts::PI * 3.0 * time).sin();
            let mut sample = 0.0;
            for harmonic in 1..=8 {
                sample += (1.0 / harmonic as f32)
                    * (2.0 * std::f32::consts::PI * 125.0 * harmonic as f32 * time).sin();
            }
            sample * envelope * 0.18
        })
        .collect()
}

fn percentile(values: &[f64], percentile: f64) -> f64 {
    let index = ((values.len() as f64 * percentile).ceil() as usize)
        .saturating_sub(1)
        .min(values.len() - 1);
    values[index]
}

fn format_rss(bytes: Option<u64>) -> String {
    bytes
        .map(|value| format!("{:.1} MiB", value as f64 / (1024.0 * 1024.0)))
        .unwrap_or_else(|| "unavailable on this platform".to_owned())
}

fn format_rss_delta(before: Option<u64>, after: Option<u64>) -> String {
    match (before, after) {
        (Some(before), Some(after)) => format!(
            "{:.1} MiB",
            (after.saturating_sub(before)) as f64 / (1024.0 * 1024.0)
        ),
        _ => "unavailable".to_owned(),
    }
}

#[cfg(target_os = "windows")]
fn process_rss_bytes() -> Option<u64> {
    use std::ffi::c_void;

    #[repr(C)]
    struct ProcessMemoryCounters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
    }

    #[link(name = "psapi")]
    unsafe extern "system" {
        fn GetProcessMemoryInfo(
            process: *mut c_void,
            counters: *mut ProcessMemoryCounters,
            size: u32,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcess() -> *mut c_void;
    }

    let mut counters = ProcessMemoryCounters {
        cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
        page_fault_count: 0,
        peak_working_set_size: 0,
        working_set_size: 0,
        quota_peak_paged_pool_usage: 0,
        quota_paged_pool_usage: 0,
        quota_peak_non_paged_pool_usage: 0,
        quota_non_paged_pool_usage: 0,
        pagefile_usage: 0,
        peak_pagefile_usage: 0,
    };
    let success = unsafe {
        GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut counters,
            std::mem::size_of::<ProcessMemoryCounters>() as u32,
        )
    };
    (success != 0).then_some(counters.working_set_size as u64)
}

#[cfg(target_os = "linux")]
fn process_rss_bytes() -> Option<u64> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    let resident_kib = status
        .lines()
        .find_map(|line| line.strip_prefix("VmRSS:"))?
        .split_whitespace()
        .next()?
        .parse::<u64>()
        .ok()?;
    Some(resident_kib * 1024)
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn process_rss_bytes() -> Option<u64> {
    None
}
