//! 带断点续传、SHA-256 校验、取消和镜像回退的文件下载。

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

pub const CANCELLED: &str = "ASR_DOWNLOAD_CANCELLED";

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|error| format!("ASR_HASH_OPEN: {error}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("ASR_HASH_READ: {error}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn part_path(target: &Path) -> std::path::PathBuf {
    let name = target
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("download");
    target.with_file_name(format!("{name}.part"))
}

/// 每类模型下载一个可取消令牌；取消后保留 .part，下次继续续传。
#[derive(Default)]
pub struct DownloadHub {
    flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

pub struct CancelToken {
    flag: Arc<AtomicBool>,
    key: String,
}

impl CancelToken {
    fn cancelled(&self) -> bool {
        self.flag.load(Ordering::Relaxed)
    }
}

impl DownloadHub {
    pub fn begin(&self, key: &str) -> CancelToken {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut flags) = self.flags.lock() {
            flags.insert(key.to_string(), flag.clone());
        }
        CancelToken {
            flag,
            key: key.to_string(),
        }
    }

    pub fn cancel(&self, key: &str) {
        if let Ok(flags) = self.flags.lock() {
            if let Some(flag) = flags.get(key) {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }

    pub fn finish(&self, token: &CancelToken) {
        if let Ok(mut flags) = self.flags.lock() {
            flags.remove(&token.key);
        }
    }
}

fn emit_progress(app: &AppHandle, event: &str, label: &str, downloaded: u64, total: u64) {
    let _ = app.emit(
        event,
        serde_json::json!({
            "file": label,
            "downloaded": downloaded,
            "total": total,
        }),
    );
}

/// 单个 URL 的下载尝试；返回 Err 时保留 .part 供重试续传。
async fn try_download(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
    target: &Path,
    label: &str,
    event: &str,
    token: &CancelToken,
) -> Result<(), String> {
    let part = part_path(target);
    let mut existing = std::fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
    let mut restarted = false;

    loop {
        if token.cancelled() {
            return Err(CANCELLED.into());
        }
        let mut request = client.get(url);
        if existing > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={existing}-"));
        }
        let mut response = request
            .send()
            .await
            .map_err(|error| format!("ASR_DOWNLOAD_FAILED: {error}"))?;
        let status = response.status();

        if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE && existing > 0 && !restarted {
            let _ = std::fs::remove_file(&part);
            existing = 0;
            restarted = true;
            continue;
        }
        if status != reqwest::StatusCode::OK && status != reqwest::StatusCode::PARTIAL_CONTENT {
            return Err(format!("ASR_DOWNLOAD_HTTP_{}", status.as_u16()));
        }

        let resume = status == reqwest::StatusCode::PARTIAL_CONTENT && existing > 0;
        let total = response.content_length().unwrap_or(0) + if resume { existing } else { 0 };
        let mut file = if resume {
            OpenOptions::new()
                .append(true)
                .open(&part)
                .map_err(|error| format!("ASR_DOWNLOAD_FILE: {error}"))?
        } else {
            existing = 0;
            File::create(&part).map_err(|error| format!("ASR_DOWNLOAD_FILE: {error}"))?
        };
        let mut downloaded = if resume { existing } else { 0 };
        let mut last_emit = 0u64;

        loop {
            if token.cancelled() {
                let _ = file.flush();
                return Err(CANCELLED.into());
            }
            let chunk = response
                .chunk()
                .await
                .map_err(|error| format!("ASR_DOWNLOAD_BODY: {error}"))?;
            let Some(chunk) = chunk else { break };
            file.write_all(&chunk)
                .map_err(|error| format!("ASR_DOWNLOAD_WRITE: {error}"))?;
            downloaded += chunk.len() as u64;
            if downloaded - last_emit >= 1_000_000 || (total > 0 && downloaded == total) {
                last_emit = downloaded;
                emit_progress(app, event, label, downloaded, total);
            }
        }
        file.flush()
            .map_err(|error| format!("ASR_DOWNLOAD_WRITE: {error}"))?;
        drop(file);
        break;
    }

    Ok(())
}

/// 依序尝试多个镜像；每个镜像失败后重试一次，全部失败才报错。
pub async fn download_verified(
    app: &AppHandle,
    client: &reqwest::Client,
    urls: &[&str],
    target: &Path,
    label: &str,
    expected_sha256: &str,
    event: &str,
    token: &CancelToken,
) -> Result<(), String> {
    let part = part_path(target);
    let mut last_error = String::from("ASR_DOWNLOAD_NO_URL");

    for url in urls {
        for attempt in 0..2 {
            if token.cancelled() {
                return Err(CANCELLED.into());
            }
            match try_download(app, client, url, target, label, event, token).await {
                Ok(()) => {
                    let actual = sha256_file(&part)?;
                    if !actual.eq_ignore_ascii_case(expected_sha256) {
                        // 校验失败可能是半包或镜像脏数据，删掉重下一次。
                        let _ = std::fs::remove_file(&part);
                        last_error = format!("ASR_CHECKSUM_FAILED: {label}");
                        break;
                    }
                    std::fs::rename(&part, target)
                        .map_err(|error| format!("ASR_DOWNLOAD_RENAME: {error}"))?;
                    return Ok(());
                }
                Err(error) if error == CANCELLED => return Err(error),
                Err(error) => {
                    last_error = error;
                    if attempt == 0 {
                        std::thread::sleep(std::time::Duration::from_millis(800));
                    }
                }
            }
        }
    }

    Err(last_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancel_token_is_shared_through_the_hub() {
        let hub = DownloadHub::default();
        let token = hub.begin("asr-model");
        assert!(!token.cancelled());
        hub.cancel("asr-model");
        assert!(token.cancelled());
        hub.finish(&token);
        hub.cancel("asr-model");
    }

    #[test]
    fn part_files_stay_next_to_the_target() {
        let target = Path::new("C:/models/model.onnx");
        assert_eq!(
            part_path(target),
            Path::new("C:/models/model.onnx.part")
        );
    }
}
