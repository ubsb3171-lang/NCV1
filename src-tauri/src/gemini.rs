use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::Agent;

const GEMINI_API_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";
const CLOUD_STT_SAMPLE_RATE: u32 = 16_000;
#[cfg(test)]
const CLOUD_STT_MIN_SAMPLES: usize = CLOUD_STT_SAMPLE_RATE as usize * 240 / 1_000;
#[cfg(test)]
const CLOUD_STT_MAX_SAMPLES: usize = CLOUD_STT_SAMPLE_RATE as usize * 18;
const CLOUD_STT_MIN_INPUT_SAMPLE_RATE: u32 = 8_000;
const CLOUD_STT_MAX_INPUT_SAMPLE_RATE: u32 = 96_000;
const CLOUD_STT_MAX_INPUT_SAMPLES: usize = CLOUD_STT_MAX_INPUT_SAMPLE_RATE as usize * 18;
const CLOUD_STT_MAX_PCM_BYTES: usize = CLOUD_STT_MAX_INPUT_SAMPLES * 2;
const CLOUD_STT_MAX_BASE64_LENGTH: usize = CLOUD_STT_MAX_PCM_BYTES.div_ceil(3) * 4;
const MIN_PCM_SIGNAL: i32 = 32;
const GEMINI_AUDIO_MODELS: [&str; 3] = [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
];
static PREFERRED_GEMINI_AUDIO_MODEL_INDEX: AtomicUsize = AtomicUsize::new(0);
const GEMINI_AUDIO_SYSTEM_INSTRUCTION: &str = "You are NOVA. Transcribe the attached audio verbatim in its original language and script, then answer the speaker in Burmese using the conversation history. Return only valid JSON with exactly two string fields: transcript and answer. Do not include markdown.";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum GeminiPart {
    Text {
        text: String,
    },
    InlineData {
        #[serde(rename = "inlineData")]
        inline_data: GeminiInlineData,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeminiInlineData {
    #[serde(rename = "mimeType")]
    pub mime_type: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeminiContent {
    pub role: String,
    pub parts: Vec<GeminiPart>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiAudioHistoryTurn {
    pub role: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiAudioReply {
    pub transcript: String,
    pub answer: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestApiKeyResult {
    pub valid: bool,
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerateContentRequest<'a> {
    contents: &'a [GeminiContent],
    #[serde(skip_serializing_if = "Option::is_none")]
    system_instruction: Option<SystemInstruction<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    generation_config: Option<GenerationConfig>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerationConfig {
    response_mime_type: &'static str,
    response_schema: AudioReplySchema,
    thinking_config: ThinkingConfig,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ThinkingConfig {
    thinking_level: &'static str,
}

#[derive(Debug, Serialize)]
struct AudioReplySchema {
    #[serde(rename = "type")]
    schema_type: &'static str,
    properties: AudioReplyProperties,
    required: [&'static str; 2],
}

#[derive(Debug, Serialize)]
struct AudioReplyProperties {
    transcript: JsonStringSchema,
    answer: JsonStringSchema,
}

#[derive(Debug, Serialize)]
struct JsonStringSchema {
    #[serde(rename = "type")]
    schema_type: &'static str,
}

#[derive(Debug, Serialize)]
struct SystemInstruction<'a> {
    parts: [GeminiPartRef<'a>; 1],
}

#[derive(Debug, Serialize)]
struct GeminiPartRef<'a> {
    text: &'a str,
}

fn build_agent(recv_body_timeout: Option<Duration>) -> Agent {
    let tls = TlsConfig::builder()
        .provider(TlsProvider::NativeTls)
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    Agent::config_builder()
        .tls_config(tls)
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_recv_body(recv_body_timeout)
        .build()
        .into()
}

fn normalize_model_id(model: &str) -> Result<&str, String> {
    let trimmed = model.trim();
    let id = trimmed.strip_prefix("models/").unwrap_or(trimmed);
    if id.is_empty()
        || id.contains("..")
        || id.contains('/')
        || id.contains('?')
        || id.contains('&')
        || id.chars().any(char::is_whitespace)
    {
        return Err(format!("Invalid Gemini model name: {model}"));
    }
    Ok(id)
}

fn extract_api_error_message(status: u16, body: &str) -> String {
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(message) = json
            .get("error")
            .and_then(|err| err.get("message"))
            .and_then(|msg| msg.as_str())
        {
            return format!("HTTP {status}: {message}");
        }
    }
    let snippet = body.trim();
    match snippet {
        "" => format!("HTTP {status}"),
        snippet => format!("HTTP {status}: {snippet}"),
    }
}

fn extract_text_from_response(json: &serde_json::Value) -> String {
    let Some(parts) = json
        .get("candidates")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.as_array())
    else {
        return String::new();
    };

    let mut out = String::new();
    for part in parts {
        if part.get("thought").and_then(|t| t.as_bool()) == Some(true) {
            continue;
        }
        if let Some(text) = part.get("text").and_then(|t| t.as_str()) {
            out.push_str(text);
        }
    }
    out
}

fn read_sse_stream<R: BufRead>(
    reader: R,
    mut on_text: impl FnMut(&str) -> Result<(), String>,
) -> Result<String, String> {
    let mut full_text = String::new();
    let mut data_lines: Vec<String> = Vec::new();

    let flush_event = |lines: &mut Vec<String>,
                       full_text: &mut String,
                       on_text: &mut dyn FnMut(&str) -> Result<(), String>|
     -> Result<(), String> {
        if lines.is_empty() {
            return Ok(());
        }
        let payload = lines.join("\n");
        lines.clear();
        let trimmed = payload.trim();
        if trimmed.is_empty() || trimmed == "[DONE]" {
            return Ok(());
        }
        let json: serde_json::Value = serde_json::from_str(trimmed)
            .map_err(|e| format!("Failed to parse Gemini stream JSON: {e}"))?;
        if let Some(err) = json.get("error") {
            let code = err.get("code").and_then(|c| c.as_u64()).unwrap_or(500) as u16;
            let message = err
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("Unknown Gemini stream error");
            return Err(format!("HTTP {code}: {message}"));
        }
        let chunk = extract_text_from_response(&json);
        if !chunk.is_empty() {
            full_text.push_str(&chunk);
            on_text(&chunk)?;
        }
        Ok(())
    };

    for line_result in reader.lines() {
        let line = line_result.map_err(|e| format!("Gemini stream read error: {e}"))?;
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            flush_event(&mut data_lines, &mut full_text, &mut on_text)?;
        } else if let Some(data) = line.strip_prefix("data:") {
            data_lines.push(data.trim_start().to_string());
        }
    }

    flush_event(&mut data_lines, &mut full_text, &mut on_text)?;
    Ok(full_text)
}

fn build_request_body<'a>(
    contents: &'a [GeminiContent],
    system_prompt: Option<&'a str>,
) -> Result<String, String> {
    let system_instruction = system_prompt
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|text| SystemInstruction {
            parts: [GeminiPartRef { text }],
        });
    let payload = GenerateContentRequest {
        contents,
        system_instruction,
        generation_config: None,
    };
    serde_json::to_string(&payload).map_err(|e| format!("Failed to serialize Gemini request: {e}"))
}

fn build_audio_reply_request_body(
    history: &[GeminiAudioHistoryTurn],
    audio_base64: String,
) -> Result<String, String> {
    let mut contents: Vec<GeminiContent> = history
        .iter()
        .filter(|turn| !turn.text.trim().is_empty())
        .map(|turn| GeminiContent {
            role: if turn.role == "assistant" || turn.role == "model" {
                "model".to_string()
            } else {
                "user".to_string()
            },
            parts: vec![GeminiPart::Text {
                text: turn.text.clone(),
            }],
        })
        .collect();
    contents.push(GeminiContent {
        role: "user".to_string(),
        parts: vec![GeminiPart::InlineData {
            inline_data: GeminiInlineData {
                mime_type: "audio/wav".to_string(),
                data: audio_base64,
            },
        }],
    });

    let payload = GenerateContentRequest {
        contents: &contents,
        system_instruction: Some(SystemInstruction {
            parts: [GeminiPartRef {
                text: GEMINI_AUDIO_SYSTEM_INSTRUCTION,
            }],
        }),
        generation_config: Some(GenerationConfig {
            response_mime_type: "application/json",
            response_schema: AudioReplySchema {
                schema_type: "OBJECT",
                properties: AudioReplyProperties {
                    transcript: JsonStringSchema {
                        schema_type: "STRING",
                    },
                    answer: JsonStringSchema {
                        schema_type: "STRING",
                    },
                },
                required: ["transcript", "answer"],
            },
            thinking_config: ThinkingConfig {
                thinking_level: "low",
            },
        }),
    };
    serde_json::to_string(&payload).map_err(|e| format!("Failed to serialize Gemini request: {e}"))
}

fn send_generate_content_request(
    agent: &Agent,
    model_id: &str,
    api_key: &str,
    request_body: &str,
) -> Result<serde_json::Value, String> {
    let url = format!("{GEMINI_API_BASE}/models/{model_id}:generateContent");
    let mut response = agent
        .post(&url)
        .header("x-goog-api-key", api_key)
        .header("Content-Type", "application/json")
        .send(request_body)
        .map_err(|error| format!("Network error contacting Gemini API: {error}"))?;

    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .read_to_string()
        .map_err(|error| format!("Failed to read Gemini response: {error}"))?;
    if !(200..300).contains(&status) {
        if status == 404 {
            list_models_for_debug(agent, api_key);
        }
        return Err(extract_api_error_message(status, &body));
    }

    serde_json::from_str(&body)
        .map_err(|error| format!("Failed to parse Gemini JSON response: {error}"))
}

fn build_pcm16_wav(pcm: &[u8], sample_rate: u32) -> Result<Vec<u8>, String> {
    if sample_rate == 0 {
        return Err("Sample rate must be greater than zero.".to_string());
    }
    if pcm.len() % 2 != 0 {
        return Err("PCM16 audio must contain complete 16-bit samples.".to_string());
    }

    let data_size = u32::try_from(pcm.len())
        .map_err(|_| "PCM16 audio is too large for a WAV file.".to_string())?;
    let riff_size = data_size
        .checked_add(36)
        .ok_or_else(|| "PCM16 audio is too large for a WAV file.".to_string())?;
    let byte_rate = sample_rate
        .checked_mul(2)
        .ok_or_else(|| "Sample rate is too large.".to_string())?;

    let mut wav = Vec::with_capacity(44 + pcm.len());
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&riff_size.to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16_u32.to_le_bytes());
    wav.extend_from_slice(&1_u16.to_le_bytes());
    wav.extend_from_slice(&1_u16.to_le_bytes());
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    wav.extend_from_slice(&byte_rate.to_le_bytes());
    wav.extend_from_slice(&2_u16.to_le_bytes());
    wav.extend_from_slice(&16_u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_size.to_le_bytes());
    wav.extend_from_slice(pcm);
    Ok(wav)
}

fn cloud_pcm_is_eligible(pcm: &[u8], sample_rate: u32) -> Result<bool, String> {
    if !(CLOUD_STT_MIN_INPUT_SAMPLE_RATE..=CLOUD_STT_MAX_INPUT_SAMPLE_RATE)
        .contains(&sample_rate)
    {
        return Err(format!(
            "Cloud STT supports sample rates from {CLOUD_STT_MIN_INPUT_SAMPLE_RATE} to {CLOUD_STT_MAX_INPUT_SAMPLE_RATE} Hz."
        ));
    }
    if pcm.len() % 2 != 0 {
        return Err("PCM16 audio must contain complete 16-bit samples.".to_string());
    }

    let sample_count = pcm.len() / 2;
    let min_samples = (sample_rate as usize * 240).div_ceil(1_000);
    if sample_count > sample_rate as usize * 18 {
        return Err("Cloud STT audio cannot exceed 18 seconds.".to_string());
    }
    if sample_count < min_samples {
        return Ok(false);
    }

    Ok(pcm
        .chunks_exact(2)
        .any(|sample| i32::from(i16::from_le_bytes([sample[0], sample[1]])).abs() > MIN_PCM_SIGNAL))
}

fn resample_pcm16_to_16k(pcm: &[u8], sample_rate: u32) -> Result<Vec<u8>, String> {
    let samples: Vec<f32> = pcm
        .chunks_exact(2)
        .map(|sample| f32::from(i16::from_le_bytes([sample[0], sample[1]])) / 32_768.0)
        .collect();
    let resampled = moe_stt::audio::to_16k(&samples, sample_rate)?;
    let mut output = Vec::with_capacity(resampled.len() * 2);
    for sample in resampled {
        let clipped = sample.clamp(-1.0, 1.0);
        let pcm_sample = (clipped * 32_768.0).round().clamp(-32_768.0, 32_767.0) as i16;
        output.extend_from_slice(&pcm_sample.to_le_bytes());
    }
    Ok(output)
}

fn should_retry_audio_model(error: &str) -> bool {
    let status = error
        .strip_prefix("HTTP ")
        .and_then(|message| message.split(':').next())
        .and_then(|status| status.parse::<u16>().ok());
    matches!(status, Some(404 | 429 | 503))
}

fn audio_model_attempt_order(start_index: usize) -> Vec<&'static str> {
    let start_index = start_index % GEMINI_AUDIO_MODELS.len();
    (0..GEMINI_AUDIO_MODELS.len())
        .map(|offset| GEMINI_AUDIO_MODELS[(start_index + offset) % GEMINI_AUDIO_MODELS.len()])
        .collect()
}

fn list_models_for_debug(agent: &Agent, api_key: &str) {
    let url = format!("{GEMINI_API_BASE}/models");
    if let Ok(mut res) = agent.get(&url).header("x-goog-api-key", api_key).call() {
        if let Ok(body) = res.body_mut().read_to_string() {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&body) {
                if let Some(models) = json.get("models").and_then(|m| m.as_array()) {
                    let ids: Vec<&str> = models
                        .iter()
                        .filter_map(|m| m.get("name").and_then(|n| n.as_str()))
                        .collect();
                    log::info!("Available Gemini models: {}", ids.join(", "));
                }
            }
        }
    }
}

#[tauri::command]
pub async fn gemini_test_api_key(api_key: String) -> Result<TestApiKeyResult, String> {
    let trimmed = api_key.trim().to_string();
    if trimmed.is_empty() {
        return Ok(TestApiKeyResult {
            valid: false,
            error: Some("API key is empty.".to_string()),
        });
    }

    tauri::async_runtime::spawn_blocking(move || {
        let agent = build_agent(Some(Duration::from_secs(30)));
        let url = format!("{GEMINI_API_BASE}/models");
        match agent.get(&url).header("x-goog-api-key", &trimmed).call() {
            Ok(mut res) => {
                let status = res.status().as_u16();
                if (200..300).contains(&status) {
                    TestApiKeyResult {
                        valid: true,
                        error: None,
                    }
                } else {
                    let body = res.body_mut().read_to_string().unwrap_or_default();
                    TestApiKeyResult {
                        valid: false,
                        error: Some(extract_api_error_message(status, &body)),
                    }
                }
            }
            Err(err) => TestApiKeyResult {
                valid: false,
                error: Some(err.to_string()),
            },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gemini_generate_content(
    model: String,
    contents: Vec<GeminiContent>,
    system_prompt: Option<String>,
) -> Result<String, String> {
    let api_key = crate::read_api_key_from_keyring()?
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
        .ok_or_else(|| {
            "API Key is missing. Please set your Gemini API Key in Settings.".to_string()
        })?;
    let model_id = normalize_model_id(&model)?.to_string();
    let request_body = build_request_body(&contents, system_prompt.as_deref())?;

    tauri::async_runtime::spawn_blocking(move || {
        let agent = build_agent(Some(Duration::from_secs(120)));
        let json = send_generate_content_request(&agent, &model_id, &api_key, &request_body)?;
        Ok(extract_text_from_response(&json))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gemini_audio_reply(
    audio_base64: String,
    sample_rate: u32,
    history: Vec<GeminiAudioHistoryTurn>,
) -> Result<GeminiAudioReply, String> {
    if audio_base64.len() > CLOUD_STT_MAX_BASE64_LENGTH {
        return Err("Cloud STT audio cannot exceed 18 seconds.".to_string());
    }
    let pcm = BASE64
        .decode(audio_base64)
        .map_err(|error| format!("Invalid base64 audio: {error}"))?;
    if !cloud_pcm_is_eligible(&pcm, sample_rate)? {
        return Err("Audio is too short or silent.".to_string());
    }
    let pcm_16k = resample_pcm16_to_16k(&pcm, sample_rate)?;
    if !cloud_pcm_is_eligible(&pcm_16k, CLOUD_STT_SAMPLE_RATE)? {
        return Err("Audio is too short or silent.".to_string());
    }
    let wav = build_pcm16_wav(&pcm_16k, CLOUD_STT_SAMPLE_RATE)?;
    let request_body = build_audio_reply_request_body(&history, BASE64.encode(wav))?;
    let api_key = crate::read_api_key_from_keyring()?
        .map(|key| key.trim().to_string())
        .filter(|key| !key.is_empty())
        .ok_or_else(|| {
            "API Key is missing. Please set your Gemini API Key in Settings.".to_string()
        })?;

    tauri::async_runtime::spawn_blocking(move || {
        let agent = build_agent(Some(Duration::from_secs(60)));
        let mut last_retryable_error = None;
        let start_index = PREFERRED_GEMINI_AUDIO_MODEL_INDEX.load(Ordering::Relaxed);
        for (offset, model_id) in audio_model_attempt_order(start_index).iter().enumerate() {
            let model_index = (start_index + offset) % GEMINI_AUDIO_MODELS.len();
            let response =
                match send_generate_content_request(&agent, model_id, &api_key, &request_body) {
                    Ok(response) => response,
                    Err(error) if should_retry_audio_model(&error) => {
                        log::warn!("Gemini audio model {model_id} unavailable: {error}; rotating");
                        last_retryable_error = Some(error);
                        continue;
                    }
                    Err(error) => return Err(error),
                };
            let response_text = extract_text_from_response(&response);
            let result: GeminiAudioReply = serde_json::from_str(&response_text)
                .map_err(|error| format!("Failed to parse Gemini audio reply: {error}"))?;
            PREFERRED_GEMINI_AUDIO_MODEL_INDEX.store(model_index, Ordering::Relaxed);
            if result.transcript.trim().is_empty() {
                return Ok(result);
            }
            if result.answer.trim().is_empty() {
                return Err("Gemini returned an incomplete audio reply.".to_string());
            }
            return Ok(result);
        }
        Err(last_retryable_error
            .unwrap_or_else(|| "All configured Gemini audio models failed.".to_string()))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn gemini_generate_content_stream(
    model: String,
    contents: Vec<GeminiContent>,
    system_prompt: Option<String>,
    on_chunk: Channel<String>,
) -> Result<String, String> {
    let api_key = crate::read_api_key_from_keyring()?
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
        .ok_or_else(|| {
            "API Key is missing. Please set your Gemini API Key in Settings.".to_string()
        })?;
    let model_id = normalize_model_id(&model)?.to_string();
    let request_body = build_request_body(&contents, system_prompt.as_deref())?;

    tauri::async_runtime::spawn_blocking(move || {
        let agent = build_agent(None);
        let url = format!("{GEMINI_API_BASE}/models/{model_id}:streamGenerateContent?alt=sse");
        let mut res = agent
            .post(&url)
            .header("x-goog-api-key", &api_key)
            .header("Content-Type", "application/json")
            .send(&request_body)
            .map_err(|e| format!("Network error contacting Gemini API: {e}"))?;

        let status = res.status().as_u16();
        if !(200..300).contains(&status) {
            let body = res.body_mut().read_to_string().unwrap_or_default();
            if status == 404 {
                list_models_for_debug(&agent, &api_key);
            }
            return Err(extract_api_error_message(status, &body));
        }

        let reader = BufReader::new(res.body_mut().as_reader());
        read_sse_stream(reader, |chunk| {
            on_chunk
                .send(chunk.to_string())
                .map_err(|e| format!("Failed to forward Gemini stream chunk: {e}"))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn normalizes_and_validates_model_names() {
        assert_eq!(
            normalize_model_id("gemini-3.8-flash").unwrap(),
            "gemini-3.8-flash"
        );
        assert_eq!(
            normalize_model_id(" models/gemini-3.8-flash ").unwrap(),
            "gemini-3.8-flash"
        );
        assert!(normalize_model_id("").is_err());
        assert!(normalize_model_id("gemini?bad=1").is_err());
        assert!(normalize_model_id("../other").is_err());
    }

    #[test]
    fn builds_generate_content_request_with_gemini_rest_field_names() {
        let contents = vec![GeminiContent {
            role: "user".to_string(),
            parts: vec![GeminiPart::Text {
                text: "Hello".to_string(),
            }],
        }];
        let body = build_request_body(&contents, Some("Be brief")).unwrap();
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();

        assert_eq!(json["contents"][0]["role"], "user");
        assert_eq!(json["contents"][0]["parts"][0]["text"], "Hello");
        assert_eq!(json["systemInstruction"]["parts"][0]["text"], "Be brief");
    }

    #[test]
    fn builds_audio_wav_with_pcm16_mono_header() {
        let pcm = [0x00, 0x80, 0xff, 0x7f];
        let wav = build_pcm16_wav(&pcm, CLOUD_STT_SAMPLE_RATE).unwrap();

        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(
            u32::from_le_bytes(wav[4..8].try_into().unwrap()),
            (wav.len() - 8) as u32
        );
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(u16::from_le_bytes(wav[20..22].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(wav[22..24].try_into().unwrap()), 1);
        assert_eq!(
            u32::from_le_bytes(wav[24..28].try_into().unwrap()),
            CLOUD_STT_SAMPLE_RATE
        );
        assert_eq!(u16::from_le_bytes(wav[34..36].try_into().unwrap()), 16);
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(&wav[44..], &pcm);
    }

    #[test]
    fn skips_silent_and_short_pcm_and_rejects_audio_over_18_seconds() {
        assert!(!cloud_pcm_is_eligible(
            &vec![0; CLOUD_STT_MIN_SAMPLES * 2 - 2],
            CLOUD_STT_SAMPLE_RATE
        )
        .unwrap());
        assert!(
            !cloud_pcm_is_eligible(&vec![0; CLOUD_STT_MIN_SAMPLES * 2], CLOUD_STT_SAMPLE_RATE)
                .unwrap()
        );
        let min_speech = vec![0x00, 0x20].repeat(CLOUD_STT_MIN_SAMPLES);
        assert!(cloud_pcm_is_eligible(&min_speech, CLOUD_STT_SAMPLE_RATE).unwrap());

        let too_long = vec![1; (CLOUD_STT_MAX_SAMPLES + 1) * 2];
        assert!(cloud_pcm_is_eligible(&too_long, CLOUD_STT_SAMPLE_RATE).is_err());
        let max_audio = vec![1, 1].repeat(CLOUD_STT_MAX_SAMPLES);
        assert!(cloud_pcm_is_eligible(&max_audio, CLOUD_STT_SAMPLE_RATE).unwrap());
        assert!(cloud_pcm_is_eligible(&[0, 0, 1], CLOUD_STT_SAMPLE_RATE).is_err());
        assert!(!cloud_pcm_is_eligible(&[0, 0], 48_000).unwrap());
        assert!(cloud_pcm_is_eligible(&[0, 0], 7_999).is_err());
    }

    #[test]
    fn resamples_common_hardware_rates_to_16khz_pcm16() {
        let input = vec![0x00, 0x20].repeat(48_000 * 240 / 1_000);
        assert!(cloud_pcm_is_eligible(&input, 48_000).unwrap());

        let resampled = resample_pcm16_to_16k(&input, 48_000).unwrap();
        assert_eq!(resampled.len(), CLOUD_STT_MIN_SAMPLES * 2);
        assert!(cloud_pcm_is_eligible(&resampled, CLOUD_STT_SAMPLE_RATE).unwrap());
    }

    #[test]
    fn audio_model_rotation_uses_free_tier_models_in_priority_order() {
        assert_eq!(
            audio_model_attempt_order(0),
            [
                "gemini-3.5-flash-lite",
                "gemini-3.1-flash-lite",
                "gemini-3.8-flash"
            ]
        );
        assert_eq!(
            audio_model_attempt_order(1),
            [
                "gemini-3.1-flash-lite",
                "gemini-3.8-flash",
                "gemini-3.5-flash-lite"
            ]
        );
        assert!(should_retry_audio_model("HTTP 404: model not found"));
        assert!(should_retry_audio_model("HTTP 429: quota exhausted"));
        assert!(should_retry_audio_model("HTTP 503: service unavailable"));
        assert!(!should_retry_audio_model("HTTP 400: invalid request"));
        assert!(!should_retry_audio_model("Network error contacting Gemini API"));
    }

    #[test]
    fn builds_single_call_audio_reply_with_history_and_json_output() {
        let history = vec![
            GeminiAudioHistoryTurn {
                role: "user".to_string(),
                text: "Earlier question".to_string(),
            },
            GeminiAudioHistoryTurn {
                role: "assistant".to_string(),
                text: "Earlier answer".to_string(),
            },
        ];
        let body = build_audio_reply_request_body(&history, "AQID".to_string()).unwrap();
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        let contents = json["contents"].as_array().unwrap();

        assert_eq!(contents[0]["role"], "user");
        assert_eq!(contents[0]["parts"][0]["text"], "Earlier question");
        assert_eq!(contents[1]["role"], "model");
        assert_eq!(contents[1]["parts"][0]["text"], "Earlier answer");
        assert_eq!(contents[2]["role"], "user");
        assert_eq!(
            contents[2]["parts"][0]["inlineData"]["mimeType"],
            "audio/wav"
        );
        assert_eq!(contents[2]["parts"][0]["inlineData"]["data"], "AQID");
        assert_eq!(
            json["systemInstruction"]["parts"][0]["text"],
            GEMINI_AUDIO_SYSTEM_INSTRUCTION
        );
        assert_eq!(
            json["generationConfig"]["responseMimeType"],
            "application/json"
        );
        assert_eq!(
            json["generationConfig"]["responseSchema"]["type"],
            "OBJECT"
        );
        assert_eq!(
            json["generationConfig"]["responseSchema"]["required"],
            serde_json::json!(["transcript", "answer"])
        );
        assert_eq!(
            json["generationConfig"]["responseSchema"]["properties"]["transcript"]["type"],
            "STRING"
        );
        assert_eq!(
            json["generationConfig"]["thinkingConfig"]["thinkingLevel"],
            "low"
        );
    }

    #[test]
    fn parses_sse_stream_and_skips_thought_parts() {
        let sse = concat!(
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"thinking...\",\"thought\":true},{\"text\":\"Hello\"}]}}]}\n\n",
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\" world\"}]}}]}\r\n\r\n",
            "data: [DONE]\n\n"
        );
        let mut chunks = Vec::new();
        let full = read_sse_stream(Cursor::new(sse.as_bytes()), |chunk| {
            chunks.push(chunk.to_string());
            Ok(())
        })
        .unwrap();

        assert_eq!(chunks, vec!["Hello", " world"]);
        assert_eq!(full, "Hello world");
    }

    #[test]
    fn surfaces_sse_error_payloads() {
        let sse = "data: {\"error\":{\"code\":404,\"message\":\"Model not found\"}}\n\n";
        let err = read_sse_stream(Cursor::new(sse.as_bytes()), |_| Ok(())).unwrap_err();
        assert_eq!(err, "HTTP 404: Model not found");
    }
}
