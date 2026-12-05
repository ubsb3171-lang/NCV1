//! သုံးနည်း: moe-stt <model_dir> <audio.wav သို့ folder> [--model file.onnx] [--json] [--dump-feats out.f32]
//! folder ပေးရင် အထဲက wav အားလုံးကို "နာမည် <tab> စာသား" နဲ့ ထုတ်တယ်

use std::path::{Path, PathBuf};
use std::time::Instant;

use moe_stt::{audio, features::FeatureExtractor, Result, Stt};

const USAGE: &str =
    "usage: moe-stt <model_dir> <audio.wav | folder> [--model file.onnx] [--json] [--dump-feats out.f32]";

fn wav_files(dir: &Path) -> Result<Vec<PathBuf>> {
    let entries = std::fs::read_dir(dir).map_err(|e| format!("{} ဖွင့်မရပါ: {e}", dir.display()))?;
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("wav")))
        .collect();
    files.sort();
    if files.is_empty() {
        return Err(format!("{} ထဲမှာ wav ဖိုင် မတွေ့ပါ", dir.display()));
    }
    Ok(files)
}

fn run() -> Result<()> {
    let mut positional = Vec::new();
    let (mut model, mut dump, mut json) = (None::<PathBuf>, None::<PathBuf>, false);
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("--json") => json = true,
            Some("--model") => model = Some(args.next().ok_or(USAGE)?.into()),
            Some("--dump-feats") => dump = Some(args.next().ok_or(USAGE)?.into()),
            _ => positional.push(PathBuf::from(arg)),
        }
    }
    let [dir, wav_path] = &positional[..] else {
        return Err(USAGE.into());
    };
    #[cfg(feature = "dynamic-ort")]
    {
        let dylib = std::env::var("ORT_DYLIB_PATH").map_err(|_| "ORT_DYLIB_PATH သတ်မှတ်ပါ")?;
        ort::init_from(dylib).map_err(|e| e.to_string())?.commit();
    }

    let model = model.unwrap_or_else(|| dir.join("model_int8.onnx"));
    if wav_path.is_dir() {
        if json || dump.is_some() {
            return Err("--json / --dump-feats က wav ဖိုင်တစ်ခုအတွက်ပဲ".into());
        }
        let files = wav_files(wav_path)?;
        let mut stt = Stt::load_with_model(dir, &model)?;
        let mut failed = 0;
        for file in &files {
            let name = file.file_name().unwrap_or_default().to_string_lossy();
            match audio::read_wav(file).and_then(|(s, rate)| stt.transcribe(&s, rate)) {
                Ok(result) => println!("{name}\t{}", result.text),
                Err(e) => {
                    eprintln!("{name}: {e}");
                    failed += 1;
                }
            }
        }
        eprintln!("[{} ဖိုင် | error {failed}]", files.len());
        return if failed == 0 {
            Ok(())
        } else {
            Err("ဖိုင်အချို့ မရပါ".into())
        };
    }

    let (samples, rate) = audio::read_wav(wav_path)?;
    if let Some(out) = dump {
        let feats = FeatureExtractor::load(dir)?.logmel(&audio::to_16k(&samples, rate)?)?;
        let bytes: Vec<u8> = feats.data.iter().flat_map(|v| v.to_le_bytes()).collect();
        std::fs::write(out, bytes).map_err(|e| e.to_string())?;
    }
    let mut stt = Stt::load_with_model(dir, &model)?;
    let start = Instant::now();
    let result = stt.transcribe(&samples, rate)?;
    let took = start.elapsed().as_secs_f64();
    let seconds = samples.len() as f64 / rate as f64;
    if json {
        println!(
            "{}",
            serde_json::json!({ "text": result.text, "ids": result.ids })
        );
    } else {
        println!("{}", result.text);
    }
    eprintln!(
        "[{seconds:.1}s audio | {took:.2}s | RTF {:.3}]",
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
