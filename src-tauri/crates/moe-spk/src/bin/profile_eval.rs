use std::{
    env, fs,
    io::{self, Read},
    path::PathBuf,
};

use moe_spk::evaluation::{evaluate_rows_at_threshold, EvaluationRow, UNVALIDATED_CAVEAT};
use serde_json::Value;

fn main() {
    eprintln!("{UNVALIDATED_CAVEAT}");
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let mut args = env::args_os().skip(1);
    let input = args.next().map(PathBuf::from);
    let output = args.next().map(PathBuf::from);
    if args.next().is_some() {
        return Err("usage: profile_eval [input.json] [output.json]".to_owned());
    }

    let text = match input {
        Some(path) => fs::read_to_string(&path)
            .map_err(|error| format!("could not read {}: {error}", path.display()))?,
        None => {
            let mut text = String::new();
            io::stdin()
                .read_to_string(&mut text)
                .map_err(|error| format!("could not read stdin: {error}"))?;
            text
        }
    };
    let request: Value =
        serde_json::from_str(&text).map_err(|error| format!("invalid input JSON: {error}"))?;
    let rows = request
        .get("rows")
        .and_then(Value::as_array)
        .ok_or("input must contain a 'rows' array")?
        .iter()
        .map(parse_row)
        .collect::<Result<Vec<_>, _>>()?;
    let current_threshold = match request.get("currentThreshold") {
        Some(value) => value
            .as_f64()
            .filter(|threshold| threshold.is_finite())
            .ok_or("currentThreshold must be a finite number")?,
        None => 0.80,
    };
    let report = evaluate_rows_at_threshold(&rows, current_threshold)?.to_json();
    let serialized = serde_json::to_string_pretty(&report)
        .map_err(|error| format!("could not encode report: {error}"))?;
    match output {
        Some(path) => fs::write(&path, format!("{serialized}\n"))
            .map_err(|error| format!("could not write {}: {error}", path.display()))?,
        None => println!("{serialized}"),
    }
    Ok(())
}

fn parse_row(value: &Value) -> Result<EvaluationRow, String> {
    let object = value
        .as_object()
        .ok_or("evaluation row must be an object")?;
    let speaker = required_string(object, "speaker")?;
    let role = required_string(object, "role")?;
    let source = required_string(object, "source")?;
    let split = required_string(object, "split")?;
    let duration_s = object
        .get("durationS")
        .and_then(Value::as_f64)
        .ok_or("evaluation row durationS must be a number")?;
    let embedding = object
        .get("embedding")
        .and_then(Value::as_array)
        .ok_or("evaluation row embedding must be an array")?
        .iter()
        .map(|value| {
            value
                .as_f64()
                .ok_or_else(|| "embedding values must be numbers".to_owned())
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(EvaluationRow {
        speaker,
        role,
        source,
        split,
        duration_s,
        embedding,
    })
}

fn required_string(object: &serde_json::Map<String, Value>, key: &str) -> Result<String, String> {
    object
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("evaluation row {key} must be a string"))
}
