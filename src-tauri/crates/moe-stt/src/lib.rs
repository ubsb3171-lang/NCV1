//! moe_stt_r1: 16 kHz wav -> log-mel + CMVN -> ONNX (CTC) -> text
//! Reference: feat_np.py, tok.py, transcribe_local.py

pub mod audio;
pub mod ctc;
pub mod features;
mod npy;
pub mod tokenizer;

use std::path::Path;

use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;

pub type Result<T> = std::result::Result<T, String>;

pub struct Stt {
    session: Session,
    features: features::FeatureExtractor,
    tokenizer: tokenizer::Tokenizer,
}

#[derive(Debug, Clone)]
pub struct Transcript {
    pub text: String,
    pub ids: Vec<usize>,
}

impl Stt {
    /// `dir` ထဲမှာ model_int8.onnx, vocab.json, cmvn.json, mel_fb.npy ရှိရမယ်။
    pub fn load(dir: &Path) -> Result<Self> {
        Self::load_with_model(dir, &dir.join("model_int8.onnx"))
    }

    pub fn load_with_model(dir: &Path, model: &Path) -> Result<Self> {
        let features = features::FeatureExtractor::load(dir)?;
        let tokenizer = tokenizer::Tokenizer::load(&dir.join("vocab.json"))?;
        let intra_threads = std::thread::available_parallelism()
            .map_or(2, |n| (n.get() / 2).clamp(2, 4));
        let session = Session::builder()
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_intra_threads(intra_threads)
            .map_err(|e| e.to_string())?
            .commit_from_file(model)
            .map_err(|e| format!("model load မရပါ {}: {e}", model.display()))?;
        Ok(Self {
            session,
            features,
            tokenizer,
        })
    }

    /// mono float32 PCM (-1..1)။ 16 kHz မဟုတ်ရင် resample လုပ်ပေးတယ်။
    pub fn transcribe(&mut self, samples: &[f32], sample_rate: u32) -> Result<Transcript> {
        let wav = audio::to_16k(samples, sample_rate)?;
        let feats = self.features.logmel(&wav)?;
        let input = Tensor::from_array(([1usize, feats.frames, features::N_MELS], feats.data))
            .map_err(|e| e.to_string())?;
        let outputs = self
            .session
            .run(ort::inputs!["feats" => input])
            .map_err(|e| format!("inference error: {e}"))?;
        let logits = outputs
            .get("logits")
            .ok_or("model မှာ 'logits' output မရှိပါ")?;
        let (shape, data) = logits
            .try_extract_tensor::<f32>()
            .map_err(|e| e.to_string())?;
        if shape.len() != 3 || shape[0] != 1 {
            return Err(format!("logits shape မမျှော်လင့်ထားတာ: {shape:?}"));
        }
        let vocab = shape[2] as usize;
        if vocab != self.tokenizer.size() {
            return Err(format!(
                "model vocab {vocab} နဲ့ vocab.json {} မကိုက်ပါ",
                self.tokenizer.size()
            ));
        }
        let ids = ctc::greedy_ids(data, vocab);
        let text = self.tokenizer.decode(&ids);
        Ok(Transcript { text, ids })
    }
}
