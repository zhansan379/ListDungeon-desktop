//! 带断点续传和 SHA-256 校验的文件下载。

use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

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

pub async fn download_verified(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
    target: &Path,
    label: &str,
    expected_sha256: &str,
    event: &str,
) -> Result<(), String> {
    let part = part_path(target);
    let mut existing = std::fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
    let mut restarted = false;

    loop {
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
        if status != reqwest::StatusCode::OK
            && status != reqwest::StatusCode::PARTIAL_CONTENT
        {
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

        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| format!("ASR_DOWNLOAD_BODY: {error}"))?
        {
            file.write_all(&chunk)
                .map_err(|error| format!("ASR_DOWNLOAD_WRITE: {error}"))?;
            downloaded += chunk.len() as u64;
            if downloaded - last_emit >= 1_000_000 || (total > 0 && downloaded == total) {
                last_emit = downloaded;
                let _ = app.emit(
                    event,
                    serde_json::json!({
                        "file": label,
                        "downloaded": downloaded,
                        "total": total,
                    }),
                );
            }
        }
        file.flush()
            .map_err(|error| format!("ASR_DOWNLOAD_WRITE: {error}"))?;
        drop(file);
        break;
    }

    let actual = sha256_file(&part)?;
    if !actual.eq_ignore_ascii_case(expected_sha256) {
        let _ = std::fs::remove_file(&part);
        return Err(format!("ASR_CHECKSUM_FAILED: {label}"));
    }

    std::fs::rename(&part, target).map_err(|error| format!("ASR_DOWNLOAD_RENAME: {error}"))?;
    Ok(())
}
