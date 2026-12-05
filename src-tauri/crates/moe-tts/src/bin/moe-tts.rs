//! သုံးနည်း: moe-tts <dir> (--text "..." | --file in.txt) [options]
//! Windows မှာ မြန်မာစာကို --file (UTF-8) နဲ့ ပေးပါ

use std::path::PathBuf;
use std::time::Instant;

use moe_tts::{write_wav, Frontend, Paths, Result, Tts};

const USAGE: &str = "usage: moe-tts <dir> (--text T | --file in.txt) [--model m.onnx] [--cmudict f] \
[--out out.wav] [--raw out.f32] [--plan] [--strict] [--noise-scale x] [--length-scale x] [--noise-w x]";

fn run() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let dir = PathBuf::from(args.next().ok_or(USAGE)?);
    let mut paths = Paths::flat(&dir, "B_e20.onnx");
    let (mut text, mut raw) = (None, None);
    let mut out = PathBuf::from("out.wav");
    let (mut plan_only, mut strict) = (false, false);
    let (mut noise, mut length, mut noise_w) = (None, None, None);
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or_else(|| USAGE.to_string());
        let number = |v: String| v.parse::<f32>().map_err(|_| USAGE.to_string());
        match arg.as_str() {
            "--text" => text = Some(value()?),
            "--file" => {
                let t = std::fs::read_to_string(value()?).map_err(|e| e.to_string())?;
                // Python text mode လို newline ကို \n ပြောင်း
                let t = t.trim_start_matches('\u{feff}').replace("\r\n", "\n");
                text = Some(t.replace('\r', "\n"));
            }
            "--model" => paths.model = value()?.into(),
            "--cmudict" => paths.cmudict = value()?.into(),
            "--out" => out = value()?.into(),
            "--raw" => raw = Some(PathBuf::from(value()?)),
            "--plan" => plan_only = true,
            "--strict" => strict = true,
            "--noise-scale" => noise = Some(number(value()?)?),
            "--length-scale" => length = Some(number(value()?)?),
            "--noise-w" => noise_w = Some(number(value()?)?),
            _ => return Err(USAGE.into()),
        }
    }
    let text = text.ok_or(USAGE)?;
    let report = |skipped: &[String]| {
        for s in skipped {
            eprintln!("SKIPPED: {s}");
        }
    };
    if plan_only {
        // model မလိုဘဲ ids ကြည့်ရန်
        let plan = Frontend::load(&paths, strict)?.plan(&text)?;
        println!(
            "{}",
            serde_json::json!({ "sentences": plan.sentences, "skipped": plan.skipped })
        );
        return Ok(());
    }

    #[cfg(feature = "dynamic-ort")]
    {
        let dylib = std::env::var("ORT_DYLIB_PATH").map_err(|_| "ORT_DYLIB_PATH သတ်မှတ်ပါ")?;
        ort::init_from(dylib).map_err(|e| e.to_string())?.commit();
    }
    let mut tts = Tts::load(&paths, strict)?;
    tts.scales.noise = noise.unwrap_or(tts.scales.noise);
    tts.scales.length = length.unwrap_or(tts.scales.length);
    tts.scales.noise_w = noise_w.unwrap_or(tts.scales.noise_w);
    let start = Instant::now();
    let result = tts.synthesize(&text)?;
    let took = start.elapsed().as_secs_f64();
    report(&result.skipped);
    if result.samples.is_empty() {
        return Err("အသံ မထွက်ပါ".into());
    }
    if let Some(raw) = raw {
        let bytes: Vec<u8> = result
            .samples
            .iter()
            .flat_map(|v| v.to_le_bytes())
            .collect();
        std::fs::write(raw, bytes).map_err(|e| e.to_string())?;
    }
    write_wav(&out, &result.samples, result.sample_rate)?;
    let seconds = result.samples.len() as f64 / result.sample_rate as f64;
    println!(
        "{} | {seconds:.2}s audio | {took:.2}s | RTF {:.3}",
        out.display(),
        took / seconds
    );
    Ok(())
}

fn main() {
    if let Err(e) = run() {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}
