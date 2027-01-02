use std::io::{BufRead, BufReader};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::Agent;

const GEMINI_API_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeminiPart {
    pub text: String,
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
struct ThinkingConfig<'a> {
    thinking_level: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    include_thoughts: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerationConfig<'a> {
    thinking_config: ThinkingConfig<'a>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerateContentRequest<'a> {
    contents: &'a [GeminiContent],
    #[serde(skip_serializing_if = "Option::is_none")]
    system_instruction: Option<SystemInstruction<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    generation_config: Option<GenerationConfig<'a>>,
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

fn extract_api_error_message_with_metadata(
    status: u16,
    body: &str,
    include_metadata: bool,
) -> String {
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(error) = json.get("error") {
            if let Some(message) = error
                .get("message")
                .and_then(|msg| msg.as_str())
            {
                let mut metadata = Vec::new();
                if include_metadata {
                    let mut quota_ids = Vec::new();
                    if let Some(details) = error.get("details").and_then(|d| d.as_array()) {
                        for detail in details {
                            if detail.get("@type").and_then(|t| t.as_str())
                                != Some("type.googleapis.com/google.rpc.QuotaFailure")
                            {
                                continue;
                            }
                            if let Some(violations) =
                                detail.get("violations").and_then(|v| v.as_array())
                            {
                                for violation in violations {
                                    if let Some(id) =
                                        violation.get("quotaId").and_then(|id| id.as_str())
                                    {
                                        quota_ids.push(id);
                                    }
                                }
                            }
                        }
                    }
                    let quota_id = quota_ids
                        .iter()
                        .find(|id| {
                            id.contains("PerDay")
                                || id.to_lowercase().contains("perday")
                                || id.to_lowercase().contains("daily")
                        })
                        .copied()
                        .or_else(|| quota_ids.first().copied());
                    if let Some(quota_id) = quota_id {
                        metadata.push(format!("nova_quota_id={quota_id}"));
                    }
                }
                if include_metadata {
                    if let Some(retry_delay) = error
                    .get("details")
                    .and_then(|d| d.as_array())
                    .and_then(|details| {
                        details.iter().find_map(|detail| {
                            if detail.get("@type").and_then(|t| t.as_str())
                                != Some("type.googleapis.com/google.rpc.RetryInfo")
                            {
                                return None;
                            }
                            detail.get("retryDelay").and_then(|d| d.as_str())
                        })
                    })
                    {
                        metadata.push(format!("nova_retry_delay={retry_delay}"));
                    }
                }

                let suffix = if metadata.is_empty() {
                    String::new()
                } else {
                    format!("\n{}", metadata.join("\n"))
                };
                return format!("HTTP {status}: {message}{suffix}");
            }

        }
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

fn extract_api_error_message(status: u16, body: &str) -> String {
    extract_api_error_message_with_metadata(status, body, true)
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
    mut on_thought: impl FnMut(&str) -> Result<(), String>,
) -> Result<String, String> {
    let mut full_text = String::new();
    let mut data_lines: Vec<String> = Vec::new();

    let flush_event = |lines: &mut Vec<String>,
                       full_text: &mut String,
                       on_text: &mut dyn FnMut(&str) -> Result<(), String>,
                       on_thought: &mut dyn FnMut(&str) -> Result<(), String>|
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
            let body = serde_json::to_string(&json)
                .unwrap_or_else(|_| format!("{{\"error\":{{\"code\":{code},\"message\":\"{message}\"}}}}"));
            return Err(extract_api_error_message(code, &body));
        }
        let Some(parts) = json
            .get("candidates")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("content"))
            .and_then(|c| c.get("parts"))
            .and_then(|p| p.as_array())
        else {
            return Ok(());
        };
        for part in parts {
            let Some(text) = part.get("text").and_then(|t| t.as_str()) else {
                continue;
            };
            if part.get("thought").and_then(|t| t.as_bool()) == Some(true) {
                on_thought(text)?;
            } else {
                full_text.push_str(text);
                on_text(text)?;
            }
        }
        Ok(())
    };

    for line_result in reader.lines() {
        let line = line_result.map_err(|e| format!("Gemini stream read error: {e}"))?;
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            flush_event(
                &mut data_lines,
                &mut full_text,
                &mut on_text,
                &mut on_thought,
            )?;
        } else if let Some(data) = line.strip_prefix("data:") {
            data_lines.push(data.trim_start().to_string());
        }
    }

    flush_event(
        &mut data_lines,
        &mut full_text,
        &mut on_text,
        &mut on_thought,
    )?;
    Ok(full_text)
}

fn build_request_body<'a>(
    contents: &'a [GeminiContent],
    system_prompt: Option<&'a str>,
    thinking_level: Option<&'a str>,
    include_thoughts: Option<bool>,
) -> Result<String, String> {
    let system_instruction = system_prompt
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|text| SystemInstruction {
            parts: [GeminiPartRef { text }],
        });
    let generation_config =
        thinking_level
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|thinking_level| GenerationConfig {
                thinking_config: ThinkingConfig {
                    thinking_level,
                    include_thoughts,
                },
            });
    let payload = GenerateContentRequest {
        contents,
        system_instruction,
        generation_config,
    };
    serde_json::to_string(&payload).map_err(|e| format!("Failed to serialize Gemini request: {e}"))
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
                        error: Some(extract_api_error_message_with_metadata(status, &body, false)),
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
    let request_body = build_request_body(&contents, system_prompt.as_deref(), None, None)?;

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
pub async fn gemini_generate_content_stream(
    model: String,
    contents: Vec<GeminiContent>,
    system_prompt: Option<String>,
    thinking_level: Option<String>,
    on_chunk: Channel<String>,
) -> Result<String, String> {
    gemini_generate_content_stream_inner(
        model,
        contents,
        system_prompt,
        thinking_level,
        None,
        on_chunk,
        None,
    )
    .await
}

#[tauri::command]
pub async fn gemini_generate_content_stream_with_thoughts(
    model: String,
    contents: Vec<GeminiContent>,
    system_prompt: Option<String>,
    thinking_level: Option<String>,
    include_thoughts: bool,
    on_chunk: Channel<String>,
    on_thought: Channel<String>,
) -> Result<String, String> {
    gemini_generate_content_stream_inner(
        model,
        contents,
        system_prompt,
        thinking_level,
        Some(include_thoughts),
        on_chunk,
        Some(on_thought),
    )
    .await
}

async fn gemini_generate_content_stream_inner(
    model: String,
    contents: Vec<GeminiContent>,
    system_prompt: Option<String>,
    thinking_level: Option<String>,
    include_thoughts: Option<bool>,
    on_chunk: Channel<String>,
    on_thought: Option<Channel<String>>,
) -> Result<String, String> {
    let api_key = crate::read_api_key_from_keyring()?
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
        .ok_or_else(|| {
            "API Key is missing. Please set your Gemini API Key in Settings.".to_string()
        })?;
    let model_id = normalize_model_id(&model)?.to_string();
    let request_body = build_request_body(
        &contents,
        system_prompt.as_deref(),
        thinking_level.as_deref(),
        include_thoughts,
    )?;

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
        read_sse_stream(
            reader,
            |chunk| {
                on_chunk
                    .send(chunk.to_string())
                    .map_err(|e| format!("Failed to forward Gemini stream chunk: {e}"))
            },
            |thought| {
                if let Some(channel) = &on_thought {
                    channel
                        .send(thought.to_string())
                        .map_err(|e| format!("Failed to forward Gemini thought summary: {e}"))?;
                }
                Ok(())
            },
        )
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
            parts: vec![GeminiPart {
                text: "Hello".to_string(),
            }],
        }];
        let body = build_request_body(&contents, Some("Be brief"), Some("MINIMAL"), None).unwrap();
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();

        assert_eq!(json["contents"][0]["role"], "user");
        assert_eq!(json["contents"][0]["parts"][0]["text"], "Hello");
        assert_eq!(json["systemInstruction"]["parts"][0]["text"], "Be brief");
        assert_eq!(
            json["generationConfig"]["thinkingConfig"]["thinkingLevel"],
            "MINIMAL"
        );
        assert!(json["generationConfig"]["thinkingConfig"]
            .get("includeThoughts")
            .is_none());

        let thinking_body = build_request_body(&contents, None, Some("LOW"), Some(true)).unwrap();
        let thinking_json: serde_json::Value = serde_json::from_str(&thinking_body).unwrap();
        assert!(
            thinking_json["generationConfig"]["thinkingConfig"]["includeThoughts"]
                .as_bool()
                .unwrap()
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
        let mut thoughts = Vec::new();
        let full = read_sse_stream(
            Cursor::new(sse.as_bytes()),
            |chunk| {
                chunks.push(chunk.to_string());
                Ok(())
            },
            |thought| {
                thoughts.push(thought.to_string());
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(chunks, vec!["Hello", " world"]);
        assert_eq!(thoughts, vec!["thinking..."]);
        assert_eq!(full, "Hello world");
    }

    #[test]
    fn surfaces_sse_error_payloads() {
        let sse = "data: {\"error\":{\"code\":404,\"message\":\"Model not found\"}}\n\n";
        let err = read_sse_stream(Cursor::new(sse.as_bytes()), |_| Ok(()), |_| Ok(())).unwrap_err();
        assert_eq!(err, "HTTP 404: Model not found");
    }

    #[test]
    fn preserves_quota_metadata_in_api_error_string() {
        let body = r#"{"error":{"code":429,"message":"Quota exceeded","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaId":"GenerateContentRequestsPerDayPerProject"}]},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"12s"}]}}"#;
        let err = extract_api_error_message(429, body);
        assert_eq!(
            err,
            "HTTP 429: Quota exceeded\nnova_quota_id=GenerateContentRequestsPerDayPerProject\nnova_retry_delay=12s"
        );
    }

    #[test]
    fn per_day_wins_when_any_violation_is_per_day() {
        let body = r#"{"error":{"code":429,"message":"Quota exceeded","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaId":"GenerateContentRequestsPerMinutePerProject"},{"quotaId":"GenerateContentRequestsPerDayPerProject"}]}]}}"#;
        let err = extract_api_error_message(429, body);
        assert_eq!(
            err,
            "HTTP 429: Quota exceeded\nnova_quota_id=GenerateContentRequestsPerDayPerProject"
        );
    }

    #[test]
    fn key_validation_hides_quota_metadata() {
        let body = r#"{"error":{"code":429,"message":"Quota exceeded","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaId":"GenerateContentRequestsPerDayPerProject"}]},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"12s"}]}}"#;
        assert_eq!(
            extract_api_error_message_with_metadata(429, body, false),
            "HTTP 429: Quota exceeded"
        );
    }
}
