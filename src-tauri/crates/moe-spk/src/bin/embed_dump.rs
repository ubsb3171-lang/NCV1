use std::{
    env,
    io::{self, Read},
    path::PathBuf,
};

use moe_spk::embedder::SpeakerEmbedder;
use serde_json::{json, Value};

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let model_path = env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .ok_or("usage: embed_dump <model.onnx>")?;
    let mut input = String::new();
    io::stdin()
        .read_to_string(&mut input)
        .map_err(|error| format!("could not read input JSON: {error}"))?;
    let request: Value =
        serde_json::from_str(&input).map_err(|error| format!("invalid input JSON: {error}"))?;
    let samples = request
        .get("samples")
        .and_then(Value::as_array)
        .ok_or("input must contain a 'samples' array")?
        .iter()
        .map(|sample| {
            sample
                .as_f64()
                .map(|value| value as f32)
                .ok_or_else(|| "audio sample must be a number".to_owned())
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut embedder = SpeakerEmbedder::load(&model_path)?;
    let embedding = embedder.embed(&samples)?;
    println!(
        "{}",
        serde_json::to_string(&json!({
            "embedding": embedding,
            "model_sha256": embedder.model_sha256(),
        }))
        .map_err(|error| format!("could not serialize embedding: {error}"))?
    );
    Ok(())
}
