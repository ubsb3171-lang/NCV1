use std::io::{BufRead, BufReader};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeBody, Request};
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::Agent;

const GEMINI_API_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";
const CLOUD_STT_SAMPLE_RATE: u32 = 16_000;
const CLOUD_STT_MIN_SAMPLES: usize = CLOUD_STT_SAMPLE_RATE as usize * 240 / 1_000;
const CLOUD_STT_MAX_SAMPLES: usize = CLOUD_STT_SAMPLE_RATE as usize * 18;
const MIN_PCM_SIGNAL: i32 = 32;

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
    };
    serde_json::to_string(&payload).map_err(|e| format!("Failed to serialize Gemini request: {e}"))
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
    if sample_rate != CLOUD_STT_SAMPLE_RATE {
        return Err(format!(
            "Cloud STT requires {CLOUD_STT_SAMPLE_RATE} Hz audio."
        ));
    }
    if pcm.len() % 2 != 0 {
        return Err("PCM16 audio must contain complete 16-bit samples.".to_string());
    }

    let sample_count = pcm.len() / 2;
    if sample_count > CLOUD_STT_MAX_SAMPLES {
        return Err("Cloud STT audio cannot exceed 18 seconds.".to_string());
    }
    if sample_count < CLOUD_STT_MIN_SAMPLES {
        return Ok(false);
    }

    Ok(pcm
        .chunks_exact(2)
        .any(|sample| i32::from(i16::from_le_bytes([sample[0], sample[1]])).abs() > MIN_PCM_SIGNAL))
}

fn build_audio_request_body(audio_base64: String) -> Result<String, String> {
    let contents = [GeminiContent {
        role: "user".to_string(),
        parts: vec![
            GeminiPart::Text {
                text: "Transcribe this audio verbatim. Return only the spoken words, in the same language as the audio. If it is Burmese, write in Burmese script. Do not translate, answer, summarize, or add labels.".to_string(),
            },
            GeminiPart::InlineData {
                inline_data: GeminiInlineData {
                    mime_type: "audio/wav".to_string(),
                    data: audio_base64,
                },
            },
        ],
    }];
    build_request_body(&contents, None)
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
        let url = format!("{GEMINI_API_BASE}/models/{model_id}:generateContent");
        let mut res = agent
            .post(&url)
            .header("x-goog-api-key", &api_key)
            .header("Content-Type", "application/json")
            .send(&request_body)
            .map_err(|e| format!("Network error contacting Gemini API: {e}"))?;

        let status = res.status().as_u16();
        let body = res
            .body_mut()
            .read_to_string()
            .map_err(|e| format!("Failed to read Gemini response: {e}"))?;

        if !(200..300).contains(&status) {
            if status == 404 {
                list_models_for_debug(&agent, &api_key);
            }
            return Err(extract_api_error_message(status, &body));
        }

        let json: serde_json::Value = serde_json::from_str(&body)
            .map_err(|e| format!("Failed to parse Gemini JSON response: {e}"))?;
        Ok(extract_text_from_response(&json))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gemini_transcribe_audio(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(pcm) = request.body() else {
        return Err("raw PCM16 bytes လိုပါတယ်".into());
    };
    let sample_rate = request
        .headers()
        .get("x-sample-rate")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u32>().ok())
        .ok_or_else(|| "x-sample-rate header လိုပါတယ်".to_string())?;
    let model = request
        .headers()
        .get("x-model")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "x-model header လိုပါတယ်".to_string())?
        .to_string();

    if !cloud_pcm_is_eligible(pcm, sample_rate)? {
        return Ok(String::new());
    }

    let model_id = normalize_model_id(&model)?.to_string();
    let wav = build_pcm16_wav(pcm, sample_rate)?;
    let audio_base64 = BASE64.encode(wav);
    let request_body = build_audio_request_body(audio_base64)?;
    let api_key = crate::read_api_key_from_keyring()?
        .map(|key| key.trim().to_string())
        .filter(|key| !key.is_empty())
        .ok_or_else(|| {
            "API Key is missing. Please set your Gemini API Key in Settings.".to_string()
        })?;

    tauri::async_runtime::spawn_blocking(move || {
        let agent = build_agent(Some(Duration::from_secs(60)));
        let url = format!("{GEMINI_API_BASE}/models/{model_id}:generateContent");
        let mut response = agent
            .post(&url)
            .header("x-goog-api-key", &api_key)
            .header("Content-Type", "application/json")
            .send(&request_body)
            .map_err(|error| format!("Network error contacting Gemini API: {error}"))?;

        let status = response.status().as_u16();
        let body = response
            .body_mut()
            .read_to_string()
            .map_err(|error| format!("Failed to read Gemini response: {error}"))?;
        if !(200..300).contains(&status) {
            if status == 404 {
                list_models_for_debug(&agent, &api_key);
            }
            return Err(extract_api_error_message(status, &body));
        }

        let json: serde_json::Value = serde_json::from_str(&body)
            .map_err(|error| format!("Failed to parse Gemini JSON response: {error}"))?;
        let transcript = extract_text_from_response(&json);
        if transcript.trim().is_empty() {
            return Err("Gemini returned no transcript.".to_string());
        }
        Ok(transcript)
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
        assert!(cloud_pcm_is_eligible(&[0, 0], 48_000).is_err());
    }

    #[test]
    fn builds_audio_request_with_inline_wav_data() {
        let body = build_audio_request_body("AQID".to_string()).unwrap();
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        let parts = json["contents"][0]["parts"].as_array().unwrap();

        assert_eq!(json["contents"][0]["role"], "user");
        assert_eq!(parts[0]["text"], "Transcribe this audio verbatim. Return only the spoken words, in the same language as the audio. If it is Burmese, write in Burmese script. Do not translate, answer, summarize, or add labels.");
        assert_eq!(parts[1]["inlineData"]["mimeType"], "audio/wav");
        assert_eq!(parts[1]["inlineData"]["data"], "AQID");
        assert!(parts[1].get("text").is_none());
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
