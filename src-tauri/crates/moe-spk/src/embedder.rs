use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Instant,
};

use ort::{
    session::{builder::GraphOptimizationLevel, Session},
    value::Tensor,
};

use crate::{
    checksum::{sha256, to_hex},
    fbank::{self, FbankConfig, ModelContract},
};

pub const MIN_INPUT_SAMPLES: usize = 8_000;
pub const MAX_INPUT_SAMPLES: usize = 320_000;
pub const APPROVED_SHIP_MODELS: &[&str] =
    &["e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25"];
pub const DEV_MODELS_ENABLED: bool = cfg!(feature = "dev-models");

fn release_build_for(debug_assertions: bool, dev_models_enabled: bool) -> bool {
    !debug_assertions && !dev_models_enabled
}

pub fn model_sha256(path: &Path) -> Result<String, String> {
    let contents = fs::read(path)
        .map_err(|error| format!("could not read speaker model {}: {error}", path.display()))?;
    Ok(to_hex(&sha256(&contents)))
}

pub struct SpeakerEmbedder {
    session: Option<Session>,
    input_name: String,
    output_name: String,
    config: FbankConfig,
    contract: ModelContract,
    model_sha256: String,
}

#[derive(Clone, Copy, Debug)]
pub struct EmbeddingTiming {
    pub fbank_ms: f64,
    pub inference_ms: f64,
    pub total_ms: f64,
}

#[derive(Clone, Debug)]
pub struct TimedEmbedding {
    pub embedding: Vec<f32>,
    pub timing: EmbeddingTiming,
}

impl SpeakerEmbedder {
    pub fn load(path: &Path) -> Result<Self, String> {
        Self::load_with_threads(path, 1)
    }

    pub fn load_with_threads(path: &Path, threads: usize) -> Result<Self, String> {
        let family_path = path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("selected_model.txt");
        let family = match fs::read_to_string(&family_path) {
            Ok(contents) => fbank::parse_selected_family(&contents)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => {
                return Err(format!(
                    "could not read selected model family {}: {error}",
                    family_path.display()
                ))
            }
        };
        let release_build = release_build_for(cfg!(debug_assertions), DEV_MODELS_ENABLED);
        Self::load_with_build_kind_and_threads(path, family.as_deref(), release_build, threads)
    }

    fn load_with_build_kind_and_threads(
        path: &Path,
        selected_family: Option<&str>,
        release_build: bool,
        threads: usize,
    ) -> Result<Self, String> {
        if threads == 0 {
            return Err("speaker ONNX threads must be positive".to_owned());
        }
        let mut file = fs::File::open(path)
            .map_err(|error| format!("speaker model not found at {}: {error}", path.display()))?;
        let mut contents = Vec::new();
        file.read_to_end(&mut contents)
            .map_err(|error| format!("could not read speaker model {}: {error}", path.display()))?;
        let model_sha256 = to_hex(&sha256(&contents));
        check_model_ship_gate(&model_sha256, release_build, APPROVED_SHIP_MODELS)?;
        let config = fbank::resolve_config(&model_sha256, selected_family, release_build)?;

        let session = Session::builder()
            .map_err(|error| format!("could not create speaker ONNX session: {error}"))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|error| format!("could not configure speaker ONNX session: {error}"))?
            .with_intra_threads(threads)
            .map_err(|error| format!("could not configure speaker ONNX threads: {error}"))?
            .commit_from_memory(&contents)
            .map_err(|error| format!("could not load speaker model {}: {error}", path.display()))?;
        let contract = {
            let metadata = session
                .metadata()
                .map_err(|error| format!("could not read speaker model metadata: {error}"))?;
            fbank::parse_model_contract(
                metadata.custom("sample_rate").as_deref(),
                metadata.custom("normalize_samples").as_deref(),
                metadata.custom("feature_normalize_type").as_deref(),
                metadata.custom("output_dim").as_deref(),
            )?
        };
        if contract.sample_rate != config.sample_rate {
            return Err(format!(
                "speaker model sample_rate {} does not match supported PCM rate {}",
                contract.sample_rate, config.sample_rate
            ));
        }
        if session.inputs().len() != 1 || session.outputs().is_empty() {
            return Err(format!(
                "speaker model must have one input and at least one output (found {} inputs, {} outputs)",
                session.inputs().len(),
                session.outputs().len()
            ));
        }
        let input_name = session.inputs()[0].name().to_owned();
        let output_name = session.outputs()[0].name().to_owned();
        if input_name.is_empty() || output_name.is_empty() {
            return Err("speaker model input or output name is empty".into());
        }
        Ok(Self {
            session: Some(session),
            input_name,
            output_name,
            config,
            contract,
            model_sha256,
        })
    }

    pub fn embed(&mut self, samples: &[f32]) -> Result<Vec<f32>, String> {
        Ok(self.embed_timed(samples)?.embedding)
    }

    pub fn embed_timed(&mut self, samples: &[f32]) -> Result<TimedEmbedding, String> {
        let total_started = Instant::now();
        validate_audio(samples)?;
        let fbank_started = Instant::now();
        let features = fbank::compute(
            samples,
            self.config,
            self.contract.normalize_samples,
            &self.contract.feature_normalize_type,
        )?;
        let fbank_ms = fbank_started.elapsed().as_secs_f64() * 1000.0;
        let input = Tensor::from_array(([1usize, features.frames, features.bins], features.data))
            .map_err(|error| format!("could not create speaker feature tensor: {error}"))?;
        let inference_started = Instant::now();
        let session = self
            .session
            .as_mut()
            .ok_or("speaker embedder has been unloaded")?;
        let outputs = session
            .run(ort::inputs![self.input_name.as_str() => input])
            .map_err(|error| format!("speaker inference failed: {error}"))?;
        let inference_ms = inference_started.elapsed().as_secs_f64() * 1000.0;
        let (_, data) = outputs
            .get(self.output_name.as_str())
            .ok_or_else(|| format!("speaker model output '{}' is missing", self.output_name))?
            .try_extract_tensor::<f32>()
            .map_err(|error| format!("speaker model output is not float32: {error}"))?;
        if data.len() != self.contract.output_dim {
            return Err(format!(
                "speaker model returned {} values; metadata output_dim is {}",
                data.len(),
                self.contract.output_dim
            ));
        }
        let embedding = normalize_embedding(data)?;
        Ok(TimedEmbedding {
            embedding,
            timing: EmbeddingTiming {
                fbank_ms,
                inference_ms,
                total_ms: total_started.elapsed().as_secs_f64() * 1000.0,
            },
        })
    }

    pub fn model_sha256(&self) -> &str {
        &self.model_sha256
    }

    pub fn contract(&self) -> &ModelContract {
        &self.contract
    }

    pub fn fbank_config(&self) -> FbankConfig {
        self.config
    }

    pub fn unload(&mut self) {
        self.session = None;
    }

    pub fn is_loaded(&self) -> bool {
        self.session.is_some()
    }
}

pub fn check_model_ship_gate(
    model_sha256: &str,
    release_build: bool,
    approved_models: &[&str],
) -> Result<(), String> {
    if release_build && !approved_models.contains(&model_sha256) {
        return Err(format!(
            "speaker model {model_sha256} is not approved for release; modelInstalled is false"
        ));
    }
    Ok(())
}

pub fn validate_audio(samples: &[f32]) -> Result<(), String> {
    if samples.len() < MIN_INPUT_SAMPLES {
        return Err(format!(
            "speaker input must be at least 0.5 seconds ({MIN_INPUT_SAMPLES} samples)"
        ));
    }
    if samples.len() > MAX_INPUT_SAMPLES {
        return Err(format!(
            "speaker input must not exceed 20 seconds ({MAX_INPUT_SAMPLES} samples)"
        ));
    }
    if samples.iter().any(|sample| !sample.is_finite()) {
        return Err("speaker input contains a non-finite sample".into());
    }
    if samples.iter().all(|sample| *sample == samples[0]) {
        return Err("speaker input is constant".into());
    }
    Ok(())
}

fn normalize_embedding(embedding: &[f32]) -> Result<Vec<f32>, String> {
    if embedding.is_empty() || embedding.iter().any(|value| !value.is_finite()) {
        return Err("speaker model produced an empty or non-finite embedding".into());
    }
    let norm = embedding
        .iter()
        .map(|value| f64::from(*value) * f64::from(*value))
        .sum::<f64>()
        .sqrt();
    if norm <= f64::EPSILON || !norm.is_finite() {
        return Err("speaker model produced a zero-length embedding".into());
    }
    Ok(embedding
        .iter()
        .map(|value| (f64::from(*value) / norm) as f32)
        .collect())
}

pub fn selected_model_path(model_directory: &Path) -> Result<Option<PathBuf>, String> {
    let selection_file = model_directory.join("selected_model.txt");
    let contents = match fs::read_to_string(&selection_file) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return choose_single_model(model_directory)
        }
        Err(error) => {
            return Err(format!(
                "could not read model selection {}: {error}",
                selection_file.display()
            ))
        }
    };
    let mut selected_name = None;
    for (index, line) in contents.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with("family=") {
            continue;
        }
        if line.contains('/') || line.contains('\\') || line.contains("..") {
            return Err(format!(
                "selected_model.txt line {} must name a file in the model directory",
                index + 1
            ));
        }
        if selected_name.replace(line.to_owned()).is_some() {
            return Err("selected_model.txt must select at most one model file".into());
        }
    }
    let Some(name) = selected_name else {
        return choose_single_model(model_directory);
    };
    let selected_path = model_directory.join(name);
    if !selected_path.is_file()
        || selected_path.extension().and_then(|ext| ext.to_str()) != Some("onnx")
    {
        return Err(format!(
            "selected speaker model is not an ONNX file: {}",
            selected_path.display()
        ));
    }
    Ok(Some(selected_path))
}

fn choose_single_model(model_directory: &Path) -> Result<Option<PathBuf>, String> {
    let entries = fs::read_dir(model_directory).map_err(|error| {
        format!(
            "could not list model directory {}: {error}",
            model_directory.display()
        )
    })?;
    let mut models = Vec::new();
    for entry in entries {
        let entry =
            entry.map_err(|error| format!("could not read model directory entry: {error}"))?;
        if entry
            .file_type()
            .map_err(|error| error.to_string())?
            .is_file()
            && entry.path().extension().and_then(|ext| ext.to_str()) == Some("onnx")
        {
            models.push(entry.path());
        }
    }
    match models.len() {
        0 => Ok(None),
        1 => Ok(models.pop()),
        count => Err(format!(
            "model directory contains {count} ONNX files; select one in selected_model.txt"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, time::SystemTime};

    #[test]
    fn rejects_invalid_lengths_nan_and_constant_input_without_model_loading() {
        assert!(validate_audio(&[]).unwrap_err().contains("0.5 seconds"));
        assert!(validate_audio(&vec![0.1; MAX_INPUT_SAMPLES + 1])
            .unwrap_err()
            .contains("20 seconds"));
        assert!(validate_audio(&vec![0.1; MIN_INPUT_SAMPLES])
            .unwrap_err()
            .contains("constant"));
        let mut samples = vec![0.0; MIN_INPUT_SAMPLES];
        samples[0] = f32::NAN;
        assert!(validate_audio(&samples).unwrap_err().contains("non-finite"));
    }

    #[test]
    fn normalizes_embedding_and_rejects_bad_values() {
        let embedding = normalize_embedding(&[3.0, 4.0]).unwrap();
        assert!((embedding[0] - 0.6).abs() < 1e-6);
        assert!((embedding[1] - 0.8).abs() < 1e-6);
        assert!(normalize_embedding(&[0.0, 0.0]).is_err());
        assert!(normalize_embedding(&[f32::NAN]).is_err());
    }

    #[test]
    fn release_ship_gate_accepts_model_a_only() {
        let approved = fbank::MODEL_A_SHA256;
        let other = "0000000000000000000000000000000000000000000000000000000000000000";
        assert_eq!(APPROVED_SHIP_MODELS, &[approved]);
        assert!(check_model_ship_gate(approved, true, APPROVED_SHIP_MODELS).is_ok());
        assert!(check_model_ship_gate(other, true, APPROVED_SHIP_MODELS).is_err());
        assert!(check_model_ship_gate(other, false, APPROVED_SHIP_MODELS).is_ok());
    }

    #[test]
    fn thread_count_must_be_positive() {
        let result = SpeakerEmbedder::load_with_build_kind_and_threads(
            Path::new("missing.onnx"),
            None,
            false,
            0,
        );
        match result {
            Err(error) => assert!(error.contains("threads")),
            Ok(_) => panic!("zero threads must be rejected"),
        }
    }

    #[test]
    fn release_ship_gate_stays_closed_but_dev_models_allows_benchmark_loading() {
        let unapproved = "0000000000000000000000000000000000000000000000000000000000000000";
        assert_eq!(APPROVED_SHIP_MODELS, &[fbank::MODEL_A_SHA256]);
        assert!(release_build_for(false, false));
        assert!(check_model_ship_gate(
            unapproved,
            release_build_for(false, false),
            APPROVED_SHIP_MODELS
        )
        .is_err());
        assert!(!release_build_for(false, true));
        assert!(check_model_ship_gate(
            unapproved,
            release_build_for(false, true),
            APPROVED_SHIP_MODELS
        )
        .is_ok());
        assert_eq!(DEV_MODELS_ENABLED, cfg!(feature = "dev-models"));
    }

    #[test]
    fn embedding_parity_with_python_onnxruntime_skips_when_model_is_unset() {
        if std::env::var_os("MOE_SPK_MODEL").is_none() {
            println!("SKIPPED: model not found");
            return;
        }
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
        let result = std::process::Command::new("python")
            .arg(repo.join("scripts/spk-parity/check_embedding.py"))
            .current_dir(&repo)
            .output()
            .expect("Python is required for model parity when MOE_SPK_MODEL is set");
        assert!(
            result.status.success(),
            "embedding parity failed:\n{}{}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        let output = String::from_utf8_lossy(&result.stdout);
        assert!(
            output.contains("embedding cosine="),
            "embedding parity did not report a cosine: {output}"
        );
    }

    #[test]
    fn model_selection_handles_single_files_explicit_choices_and_traversal() {
        let unique = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("moe-spk-selection-{unique}"));
        fs::create_dir(&directory).unwrap();
        let first = directory.join("first.onnx");
        let second = directory.join("second.onnx");
        fs::write(&first, b"not loaded by the selector").unwrap();
        assert_eq!(
            selected_model_path(&directory).unwrap(),
            Some(first.clone())
        );
        fs::write(&second, b"not loaded by the selector").unwrap();
        assert!(selected_model_path(&directory).is_err());
        fs::write(
            directory.join("selected_model.txt"),
            "second.onnx\nfamily=3dspeaker-campplus\n",
        )
        .unwrap();
        assert_eq!(selected_model_path(&directory).unwrap(), Some(second));
        fs::write(directory.join("selected_model.txt"), "..\\outside.onnx\n").unwrap();
        assert!(selected_model_path(&directory).is_err());
        fs::remove_dir_all(&directory).unwrap();
    }
}
