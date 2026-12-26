use std::{
    env,
    path::{Path, PathBuf},
    time::Instant,
};

use moe_spk::embedder::{selected_model_path, SpeakerEmbedder};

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

    println!("RSS before load: {}", format_rss(process_rss_bytes()));
    let mut embedder = SpeakerEmbedder::load(&model_path)?;
    println!("RSS after load: {}", format_rss(process_rss_bytes()));
    println!("model SHA-256: {}", embedder.model_sha256());
    println!("input | p50 ms | p95 ms");

    let mut last_rss = None;
    for seconds in [1usize, 2, 3, 5, 8] {
        let samples = voiced_samples(seconds);
        for _ in 0..5 {
            embedder.embed(&samples)?;
        }
        let mut durations_ms = Vec::with_capacity(50);
        for _ in 0..50 {
            let started = Instant::now();
            embedder.embed(&samples)?;
            durations_ms.push(started.elapsed().as_secs_f64() * 1000.0);
        }
        durations_ms.sort_by(f64::total_cmp);
        let p50 = percentile(&durations_ms, 0.50);
        let p95 = percentile(&durations_ms, 0.95);
        println!("{seconds}s | {p50:.2} | {p95:.2}");
        last_rss = process_rss_bytes();
    }
    println!("RSS after runs: {}", format_rss(last_rss));
    Ok(())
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
