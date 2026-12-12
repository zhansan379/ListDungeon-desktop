//! 练习录音导出：用系统保存对话框选位置，避免前端引入 fs 插件。

use base64::Engine;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn recording_export(
    app: AppHandle,
    file_name: String,
    bytes_base64: String,
) -> Result<bool, String> {
    // 保存对话框是阻塞 API，放到独立线程，避免占住 IPC 线程。
    tauri::async_runtime::spawn_blocking(move || save_file(app, file_name, bytes_base64))
        .await
        .map_err(|error| format!("RECORDING_TASK: {error}"))?
}

fn save_file(app: AppHandle, file_name: String, bytes_base64: String) -> Result<bool, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(bytes_base64.trim())
        .map_err(|error| format!("RECORDING_BASE64: {error}"))?;
    if bytes.is_empty() {
        return Err("RECORDING_EMPTY".into());
    }

    let dialog = app.dialog().file().set_file_name(&file_name);
    let Some(target) = dialog.blocking_save_file() else {
        return Ok(false);
    };
    let path = target
        .into_path()
        .map_err(|error| format!("RECORDING_PATH: {error}"))?;
    std::fs::write(&path, bytes).map_err(|error| format!("RECORDING_WRITE: {error}"))?;
    Ok(true)
}
