use std::io::{self, Read};

use moe_spk::fbank::{compute, resolve_config, MODEL_A_SHA256};
use serde_json::{json, Value};

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let mut input = String::new();
    io::stdin()
        .read_to_string(&mut input)
        .map_err(|error| format!("could not read input JSON: {error}"))?;
    let request: Value =
        serde_json::from_str(&input).map_err(|error| format!("invalid input JSON: {error}"))?;
    let signals = request
        .get("signals")
        .and_then(Value::as_array)
        .ok_or("input must contain a 'signals' array")?;
    let config = resolve_config(MODEL_A_SHA256, None, false)?;
    let mut result = Vec::with_capacity(signals.len());
    for signal in signals {
        let name = signal
            .get("name")
            .and_then(Value::as_str)
            .ok_or("each signal requires a string 'name'")?;
        let samples = parse_samples(
            signal
                .get("samples")
                .ok_or("each signal requires 'samples'")?,
        )?;
        let features = compute(&samples, config, true, "global-mean")?;
        result.push(json!({
            "name": name,
            "frames": features.frames,
            "bins": features.bins,
            "data": features.data,
        }));
    }
    println!(
        "{}",
        serde_json::to_string(&json!({ "signals": result }))
            .map_err(|error| format!("could not serialize results: {error}"))?
    );
    Ok(())
}

fn parse_samples(value: &Value) -> Result<Vec<f32>, String> {
    value
        .as_array()
        .ok_or("'samples' must be an array")?
        .iter()
        .map(|value| {
            value
                .as_f64()
                .map(|sample| sample as f32)
                .ok_or_else(|| "sample must be a number".to_owned())
        })
        .collect()
}
