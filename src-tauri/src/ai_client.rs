//! OpenAI 兼容的 Chat Completions 客户端。
//!
//! WebView 里的 fetch 会受 CORS 限制，第三方服务商也未必允许跨域，
//! 所以 AI 请求统一放到 Rust 侧，和 WebDAV 一样复用 reqwest。

use base64::Engine;
use std::time::Duration;

#[derive(serde::Deserialize)]
pub struct AiChatMessage {
    role: String,
    content: String,
}

#[derive(serde::Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct AiTokenUsage {
    prompt_tokens: u32,
    completion_tokens: u32,
    total_tokens: u32,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatResult {
    content: String,
    usage: Option<AiTokenUsage>,
}

#[allow(deprecated)]
fn install_crypto_provider() {
    // 与更新插件、WebDAV 共用 ring，避免再引入一套 aws-lc / cmake 构建链。
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
}

fn chat_url(endpoint: &str) -> String {
    let base = endpoint.trim().trim_end_matches('/');
    if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    }
}

/// DeepSeek 的 ASR 路径是 /v1/tools/asr；兼容用户把 base 填成带 /v1 的形式。
fn asr_url(endpoint: &str) -> Result<String, String> {
    let base = endpoint.trim().trim_end_matches('/');
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err("AI_ENDPOINT_INVALID: 接口地址需要以 http:// 或 https:// 开头".into());
    }
    if base.ends_with("/v1") {
        Ok(format!("{base}/tools/asr"))
    } else {
        Ok(format!("{base}/v1/tools/asr"))
    }
}

fn snippet(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}

async fn send_chat(
    client: &reqwest::Client,
    url: &str,
    api_key: &str,
    body: &serde_json::Value,
) -> Result<(reqwest::StatusCode, String), String> {
    let response = client
        .post(url)
        .bearer_auth(api_key)
        .header(reqwest::header::ACCEPT, "application/json")
        .json(body)
        .send()
        .await
        .map_err(|error| format!("AI_REQUEST_FAILED: {error}"))?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("AI_BODY_FAILED: {error}"))?;
    Ok((status, text))
}

fn extract_content(text: &str) -> Result<AiChatResult, String> {
    let data: serde_json::Value =
        serde_json::from_str(text).map_err(|error| format!("AI_RESPONSE_INVALID: {error}"))?;
    let content = data["choices"][0]["message"]["content"]
        .as_str()
        .or_else(|| data["choices"][0]["text"].as_str())
        .ok_or_else(|| format!("AI_RESPONSE_EMPTY: {}", snippet(text, 300)))?;

    let input = data["usage"]["prompt_tokens"].as_u64().unwrap_or(0) as u32;
    let output = data["usage"]["completion_tokens"].as_u64().unwrap_or(0) as u32;
    let total = data["usage"]["total_tokens"]
        .as_u64()
        .map(|value| value as u32)
        .unwrap_or(input.saturating_add(output));
    let usage = if input > 0 || output > 0 {
        Some(AiTokenUsage {
            prompt_tokens: input,
            completion_tokens: output,
            total_tokens: total,
        })
    } else {
        None
    };

    Ok(AiChatResult {
        content: content.trim().to_string(),
        usage,
    })
}

fn is_deepseek_endpoint(endpoint: &str) -> bool {
    url::Url::parse(endpoint)
        .ok()
        .and_then(|parsed| parsed.host_str().map(str::to_string))
        .map(|host| host.ends_with("deepseek.com"))
        .unwrap_or(false)
}

#[tauri::command]
pub async fn ai_chat(
    endpoint: String,
    model: String,
    api_key: String,
    messages: Vec<AiChatMessage>,
    max_tokens: Option<u32>,
    temperature: Option<f32>,
) -> Result<AiChatResult, String> {
    let base = endpoint.trim();
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err("AI_ENDPOINT_INVALID: 接口地址需要以 http:// 或 https:// 开头".into());
    }
    if model.trim().is_empty() {
        return Err("AI_MODEL_EMPTY: 模型不能为空".into());
    }
    if api_key.trim().is_empty() {
        return Err("AI_KEY_EMPTY: API Key 不能为空".into());
    }
    if messages.is_empty() {
        return Err("AI_MESSAGES_EMPTY: 没有可发送的消息".into());
    }

    install_crypto_provider();

    let mut body = serde_json::json!({
        "model": model.trim(),
        "messages": messages
            .iter()
            .map(|message| serde_json::json!({
                "role": message.role,
                "content": message.content,
            }))
            .collect::<Vec<_>>(),
        "temperature": temperature.unwrap_or(0.3),
        "max_tokens": max_tokens.unwrap_or(1200),
        "stream": false,
        "response_format": { "type": "json_object" },
    });

    // DeepSeek 默认开启思考模式；点评任务不需要，关掉能明显降低延迟和输出计费。
    if is_deepseek_endpoint(base) {
        body["thinking"] = serde_json::json!({ "type": "disabled" });
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|error| format!("AI_CLIENT_FAILED: {error}"))?;

    let url = chat_url(base);
    let (mut status, mut text) = send_chat(&client, &url, api_key.trim(), &body).await?;

    // 一些 OpenAI 兼容服务商不接受 response_format / thinking，返回 400/422 时去掉后重试一次。
    if status.as_u16() == 400 || status.as_u16() == 422 {
        let lower = text.to_ascii_lowercase();
        if lower.contains("response_format")
            || lower.contains("json_object")
            || lower.contains("thinking")
        {
            let mut fallback = body.clone();
            if let Some(object) = fallback.as_object_mut() {
                object.remove("response_format");
                object.remove("thinking");
            }
            let (next_status, next_text) =
                send_chat(&client, &url, api_key.trim(), &fallback).await?;
            status = next_status;
            text = next_text;
        }
    }

    if !status.is_success() {
        return Err(format!(
            "AI_HTTP_{}: {}",
            status.as_u16(),
            snippet(&text, 500)
        ));
    }

    extract_content(&text)
}

#[tauri::command]
pub async fn ai_transcribe(
    endpoint: String,
    api_key: String,
    wav_base64: String,
) -> Result<String, String> {
    let wav = base64::engine::general_purpose::STANDARD
        .decode(wav_base64.trim())
        .map_err(|error| format!("AI_AUDIO_INVALID: {error}"))?;
    if wav.is_empty() {
        return Err("AI_AUDIO_EMPTY: 没有录音数据".into());
    }
    if api_key.trim().is_empty() {
        return Err("AI_KEY_EMPTY: API Key 不能为空".into());
    }

    install_crypto_provider();
    let url = asr_url(&endpoint)?;
    let part = reqwest::multipart::Part::bytes(wav)
        .file_name("answer.wav")
        .mime_str("audio/wav")
        .map_err(|error| format!("AI_AUDIO_PART_FAILED: {error}"))?;
    let form = reqwest::multipart::Form::new().part("file", part);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|error| format!("AI_CLIENT_FAILED: {error}"))?;

    let response = client
        .post(&url)
        .bearer_auth(api_key.trim())
        .multipart(form)
        .send()
        .await
        .map_err(|error| format!("AI_REQUEST_FAILED: {error}"))?;

    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("AI_BODY_FAILED: {error}"))?;

    if !status.is_success() {
        return Err(format!(
            "AI_HTTP_{}: {}",
            status.as_u16(),
            snippet(&text, 500)
        ));
    }

    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|error| format!("AI_RESPONSE_INVALID: {error}"))?;
    let content = data["text"]
        .as_str()
        .ok_or_else(|| format!("AI_RESPONSE_EMPTY: {}", snippet(&text, 300)))?;

    Ok(content.trim().to_string())
}
