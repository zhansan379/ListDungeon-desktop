//! 本地流式 ASR：sherpa-onnx online websocket server + streaming paraformer。

use std::fs::File;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::download::download_verified;

const ARCHIVE_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.12.9/sherpa-onnx-v1.12.9-win-x64-shared.tar.bz2";
const ENCODER_URL: &str = "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-paraformer-bilingual-zh-en/resolve/main/encoder.int8.onnx";
const DECODER_URL: &str = "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-paraformer-bilingual-zh-en/resolve/main/decoder.int8.onnx";
const TOKENS_URL: &str = "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-paraformer-bilingual-zh-en/resolve/main/tokens.txt";

const ARCHIVE_SHA256: &str =
    "57a0dff63c468ed067c6ffd1a9c9b6f66f4cf73304d44b5f17518010ce2e0977";
const ENCODER_SHA256: &str =
    "81a70226a8934e6ed92aa1d4fc486b428b5398e2f2619ed4897b7294cab90e9a";
const DECODER_SHA256: &str =
    "f3cca9f77bb9d93c8fcbfb63ae617b6b1ee96818df3aa3b151c40658fe38594f";
const TOKENS_SHA256: &str =
    "59aba8873a2ed1e122c25fee421e25f283b63290efbde85c1f01a853d83cb6e6";

const EXE_NAME: &str = "sherpa-onnx-online-websocket-server.exe";
const ENCODER_NAME: &str = "encoder.int8.onnx";
const DECODER_NAME: &str = "decoder.int8.onnx";
const TOKENS_NAME: &str = "tokens.txt";
const DLLS: [&str; 4] = [
    "onnxruntime.dll",
    "onnxruntime_providers_shared.dll",
    "sherpa-onnx-c-api.dll",
    "cargs.dll",
];

#[derive(Default)]
pub struct StreamState {
    child: Mutex<Option<Child>>,
}

impl Drop for StreamState {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.child.lock() {
            if let Some(mut child) = slot.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamModelStatus {
    installed: bool,
    size: u64,
}

fn model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("models").join("streaming-paraformer"))
        .map_err(|error| format!("APP_DATA_DIR_UNAVAILABLE: {error}"))
}

fn sidecar_installed(dir: &Path) -> bool {
    dir.join(EXE_NAME).is_file() && DLLS.iter().all(|name| dir.join(name).is_file())
}

fn is_installed(dir: &Path) -> bool {
    sidecar_installed(dir)
        && dir.join(ENCODER_NAME).is_file()
        && dir.join(DECODER_NAME).is_file()
        && dir.join(TOKENS_NAME).is_file()
}

fn status_of(dir: &Path) -> StreamModelStatus {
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
    StreamModelStatus {
        installed: is_installed(dir),
        size,
    }
}

#[tauri::command]
pub fn asr_stream_status(app: AppHandle) -> Result<StreamModelStatus, String> {
    Ok(status_of(&model_dir(&app)?))
}

#[tauri::command]
pub async fn asr_stream_download(app: AppHandle) -> Result<StreamModelStatus, String> {
    let dir = model_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|error| format!("ASR_DIR_FAILED: {error}"))?;
    if is_installed(&dir) {
        return Ok(status_of(&dir));
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(1800))
        .build()
        .map_err(|error| format!("AI_CLIENT_FAILED: {error}"))?;

    if !sidecar_installed(&dir) {
        let archive = dir.join("sherpa-onnx-stream.tar.bz2");
        download_verified(
            &app,
            &client,
            ARCHIVE_URL,
            &archive,
            "sidecar",
            ARCHIVE_SHA256,
            "asr-stream-progress",
        )
        .await?;
        extract_sidecar(&archive, &dir)?;
        let _ = std::fs::remove_file(&archive);
    }

    download_verified(
        &app,
        &client,
        ENCODER_URL,
        &dir.join(ENCODER_NAME),
        "encoder",
        ENCODER_SHA256,
        "asr-stream-progress",
    )
    .await?;
    download_verified(
        &app,
        &client,
        DECODER_URL,
        &dir.join(DECODER_NAME),
        "decoder",
        DECODER_SHA256,
        "asr-stream-progress",
    )
    .await?;
    download_verified(
        &app,
        &client,
        TOKENS_URL,
        &dir.join(TOKENS_NAME),
        "tokens",
        TOKENS_SHA256,
        "asr-stream-progress",
    )
    .await?;

    Ok(status_of(&dir))
}

#[tauri::command]
pub fn asr_stream_delete(
    app: AppHandle,
    state: tauri::State<StreamState>,
) -> Result<(), String> {
    stop_stream(&state);
    let dir = model_dir(&app)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|error| format!("ASR_DELETE_FAILED: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn asr_stream_start(
    app: AppHandle,
    state: tauri::State<StreamState>,
) -> Result<u16, String> {
    let dir = model_dir(&app)?;
    if !is_installed(&dir) {
        return Err("ASR_MODEL_MISSING: 本地流式模型未下载".into());
    }

    stop_stream(&state);

    let listener =
        TcpListener::bind("127.0.0.1:0").map_err(|error| format!("ASR_PORT_FAILED: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("ASR_PORT_FAILED: {error}"))?
        .port();
    drop(listener);

    let mut command = Command::new(dir.join(EXE_NAME));
    command
        .current_dir(&dir)
        .arg(format!("--port={port}"))
        .arg(format!("--tokens={}", dir.join(TOKENS_NAME).display()))
        .arg(format!(
            "--paraformer-encoder={}",
            dir.join(ENCODER_NAME).display()
        ))
        .arg(format!(
            "--paraformer-decoder={}",
            dir.join(DECODER_NAME).display()
        ))
        .arg("--num-work-threads=1")
        .arg("--num-io-threads=1")
        .arg("--enable-endpoint=false")
        .arg(format!("--log-file={}", dir.join("server.log").display()));

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }

    let child = command
        .spawn()
        .map_err(|error| format!("ASR_SERVER_START: {error}"))?;
    {
        let mut slot = state
            .child
            .lock()
            .map_err(|_| "ASR_SERVER_LOCK: poisoned".to_string())?;
        *slot = Some(child);
    }

    for _ in 0..200 {
        if TcpStream::connect_timeout(
            &format!("127.0.0.1:{port}")
                .parse()
                .map_err(|error| format!("ASR_PORT_PARSE: {error}"))?,
            Duration::from_millis(150),
        )
        .is_ok()
        {
            return Ok(port);
        }
        std::thread::sleep(Duration::from_millis(100));
    }

    stop_stream(&state);
    Err("ASR_SERVER_TIMEOUT: 本地流式服务启动超时".into())
}

#[tauri::command]
pub fn asr_stream_stop(state: tauri::State<StreamState>) -> Result<(), String> {
    stop_stream(&state);
    Ok(())
}

fn stop_stream(state: &StreamState) {
    if let Ok(mut slot) = state.child.lock() {
        if let Some(mut child) = slot.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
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
        if name != EXE_NAME && !DLLS.contains(&name) {
            continue;
        }
        entry
            .unpack(dir.join(name))
            .map_err(|error| format!("ASR_ARCHIVE_UNPACK: {error}"))?;
    }

    if !sidecar_installed(dir) {
        return Err("ASR_ARCHIVE_INCOMPLETE".into());
    }
    Ok(())
}
