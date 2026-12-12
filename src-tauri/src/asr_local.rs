//! 本地离线 ASR：运行时下载 sherpa-onnx 命令行程序与 SenseVoice 模型。
//!
//! 不使用 Rust 绑定，避免 bindgen/libclang 和原生 DLL 打包问题；
//! 识别时调用 sidecar 的 `sherpa-onnx-offline.exe`，读取它输出的 JSON。

use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use base64::Engine;
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::download::{download_verified, CancelToken, DownloadHub};

const DOWNLOAD_KEY: &str = "asr-model";

const SIDECAR_ARCHIVE: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.12.9/sherpa-onnx-v1.12.9-win-x64-shared.tar.bz2";
/// 国内网络访问 GitHub/HuggingFace 常失败；镜像只做兜底，仍按 SHA-256 校验。
const SIDECAR_MIRROR: &str = "https://ghproxy.net/https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.12.9/sherpa-onnx-v1.12.9-win-x64-shared.tar.bz2";
const MODEL_URL: &str = "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx";
const MODEL_MIRROR: &str = "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx";
const TOKENS_URL: &str = "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt";
const TOKENS_MIRROR: &str = "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt";

const ARCHIVE_SHA256: &str =
    "57a0dff63c468ed067c6ffd1a9c9b6f66f4cf73304d44b5f17518010ce2e0977";
const MODEL_SHA256: &str =
    "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51";
const TOKENS_SHA256: &str =
    "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc";

const EXE_NAME: &str = "sherpa-onnx-offline.exe";
const MODEL_NAME: &str = "model.int8.onnx";
const TOKENS_NAME: &str = "tokens.txt";
const SIDECAR_DLLS: [&str; 4] = [
    "onnxruntime.dll",
    "onnxruntime_providers_shared.dll",
    "sherpa-onnx-c-api.dll",
    "cargs.dll",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrModelStatus {
    installed: bool,
    size: u64,
}

fn model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("models").join("sense-voice"))
        .map_err(|error| format!("APP_DATA_DIR_UNAVAILABLE: {error}"))
}

fn sidecar_installed(dir: &Path) -> bool {
    dir.join(EXE_NAME).is_file() && SIDECAR_DLLS.iter().all(|name| dir.join(name).is_file())
}

fn is_installed(dir: &Path) -> bool {
    sidecar_installed(dir)
        && dir.join(MODEL_NAME).is_file()
        && dir.join(TOKENS_NAME).is_file()
}

fn status_of(dir: &Path) -> AsrModelStatus {
    let mut size = 0;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    size += meta.len();
                }
            }
        }
    }
    AsrModelStatus {
        installed: is_installed(dir),
        size,
    }
}

#[tauri::command]
pub fn asr_model_status(app: AppHandle) -> Result<AsrModelStatus, String> {
    let dir = model_dir(&app)?;
    Ok(status_of(&dir))
}

#[tauri::command]
pub async fn asr_model_download(
    app: AppHandle,
    hub: tauri::State<'_, DownloadHub>,
) -> Result<AsrModelStatus, String> {
    let token = hub.begin(DOWNLOAD_KEY);
    let result = run_download(&app, &token).await;
    hub.finish(&token);
    result
}

#[tauri::command]
pub fn asr_model_cancel_download(hub: tauri::State<DownloadHub>) {
    hub.cancel(DOWNLOAD_KEY);
}

async fn run_download(app: &AppHandle, token: &CancelToken) -> Result<AsrModelStatus, String> {
    let dir = model_dir(app)?;
    std::fs::create_dir_all(&dir).map_err(|error| format!("ASR_DIR_FAILED: {error}"))?;
    if is_installed(&dir) {
        return Ok(status_of(&dir));
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(1800))
        .build()
        .map_err(|error| format!("AI_CLIENT_FAILED: {error}"))?;

    let archive = dir.join("sherpa-onnx-sidecar.tar.bz2");
    download_verified(
        app,
        &client,
        &[SIDECAR_ARCHIVE, SIDECAR_MIRROR],
        &archive,
        "sidecar",
        ARCHIVE_SHA256,
        "asr-model-progress",
        token,
    )
    .await?;
    extract_sidecar(&archive, &dir)?;
    let _ = std::fs::remove_file(&archive);

    download_verified(
        app,
        &client,
        &[MODEL_URL, MODEL_MIRROR],
        &dir.join(MODEL_NAME),
        "model",
        MODEL_SHA256,
        "asr-model-progress",
        token,
    )
    .await?;
    download_verified(
        app,
        &client,
        &[TOKENS_URL, TOKENS_MIRROR],
        &dir.join(TOKENS_NAME),
        "tokens",
        TOKENS_SHA256,
        "asr-model-progress",
        token,
    )
    .await?;

    Ok(status_of(&dir))
}

#[tauri::command]
pub fn asr_model_delete(
    app: AppHandle,
    hub: tauri::State<DownloadHub>,
) -> Result<(), String> {
    hub.cancel(DOWNLOAD_KEY);
    let dir = model_dir(&app)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|error| format!("ASR_DELETE_FAILED: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn ai_transcribe_local(app: AppHandle, wav_base64: String) -> Result<String, String> {
    let dir = model_dir(&app)?;
    if !is_installed(&dir) {
        return Err("ASR_MODEL_MISSING: 本地模型未下载".into());
    }
    let wav = base64::engine::general_purpose::STANDARD
        .decode(wav_base64.trim())
        .map_err(|error| format!("ASR_AUDIO_INVALID: {error}"))?;
    if wav.is_empty() {
        return Err("AI_AUDIO_EMPTY: 没有录音数据".into());
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis())
        .unwrap_or(0);
    let wav_path = std::env::temp_dir().join(format!("listdungeon-asr-{stamp}.wav"));
    std::fs::write(&wav_path, &wav).map_err(|error| format!("ASR_WAV_FAILED: {error}"))?;

    let result = run_sidecar(&dir, &wav_path);
    let _ = std::fs::remove_file(&wav_path);
    result
}

fn run_sidecar(dir: &Path, wav: &Path) -> Result<String, String> {
    let exe = dir.join(EXE_NAME);
    let mut command = Command::new(exe);
    command
        .current_dir(dir)
        .arg(format!("--tokens={}", dir.join(TOKENS_NAME).display()))
        .arg(format!(
            "--sense-voice-model={}",
            dir.join(MODEL_NAME).display()
        ))
        .arg("--sense-voice-language=auto")
        .arg("--sense-voice-use-itn=true")
        .arg("--num-threads=2")
        .arg(wav);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }

    let output = command
        .output()
        .map_err(|error| format!("ASR_SIDECAR_FAILED: {error}"))?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);

    if !output.status.success() {
        return Err(format!("ASR_FAILED: {}", snippet(&stderr, 500)));
    }

    parse_text(&stderr)
        .or_else(|| parse_text(&stdout))
        .ok_or_else(|| format!("ASR_FAILED: {}", snippet(&stderr, 300)))
}

fn parse_text(output: &str) -> Option<String> {
    for line in output.lines().rev() {
        let line = line.trim();
        if !line.starts_with('{') {
            continue;
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        if let Some(text) = value["text"].as_str() {
            let text = text.trim();
            if !text.is_empty() {
                return Some(text.to_string());
            }
        }
    }
    None
}

fn snippet(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}

fn extract_sidecar(archive: &Path, dir: &Path) -> Result<(), String> {
    let file = File::open(archive).map_err(|error| format!("ASR_ARCHIVE_OPEN: {error}"))?;
    let decoder = bzip2::read::BzDecoder::new(file);
    let mut tar = tar::Archive::new(decoder);
    let entries = tar
        .entries()
        .map_err(|error| format!("ASR_ARCHIVE_READ: {error}"))?;

    for entry in entries {
        let mut entry = entry.map_err(|error| format!("ASR_ARCHIVE_ENTRY: {error}"))?;
        let path = entry
            .path()
            .map_err(|error| format!("ASR_ARCHIVE_PATH: {error}"))?
            .to_string_lossy()
            .into_owned();
        let name = path.rsplit('/').next().unwrap_or("");
        if name != EXE_NAME && !SIDECAR_DLLS.contains(&name) {
            continue;
        }
        let target = dir.join(name);
        entry
            .unpack(&target)
            .map_err(|error| format!("ASR_ARCHIVE_UNPACK: {error}"))?;
    }

    if !sidecar_installed(dir) {
        return Err("ASR_ARCHIVE_INCOMPLETE".into());
    }
    Ok(())
}
