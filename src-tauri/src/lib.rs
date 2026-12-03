use base64::Engine;
use rusqlite::types::Value as SqlValue;
use rusqlite::Connection;
use serde_json::{Map, Number, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

struct DbState {
    conns: Mutex<HashMap<String, Connection>>,
}

impl Default for DbState {
    fn default() -> Self {
        Self {
            conns: Mutex::new(HashMap::new()),
        }
    }
}

fn to_values(params: Vec<Value>) -> Vec<SqlValue> {
    params
        .into_iter()
        .map(|value| match value {
            Value::Null => SqlValue::Null,
            Value::Bool(value) => SqlValue::Integer(if value { 1 } else { 0 }),
            Value::Number(number) => number
                .as_i64()
                .map(SqlValue::Integer)
                .or_else(|| number.as_f64().map(SqlValue::Real))
                .unwrap_or(SqlValue::Null),
            Value::String(value) => SqlValue::Text(value),
            Value::Array(items) => {
                let bytes: Vec<u8> = items
                    .into_iter()
                    .filter_map(|item| item.as_u64().map(|byte| byte as u8))
                    .collect();
                SqlValue::Blob(bytes)
            }
            _ => SqlValue::Null,
        })
        .collect()
}

fn db_path(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("APP_DATA_DIR_UNAVAILABLE: {error}"))?;
    std::fs::create_dir_all(&dir).map_err(|error| format!("CREATE_DIR_FAILED: {error}"))?;
    Ok(dir.join(format!("{name}.db")))
}

/// 打开连接：单文件单连接，事务天然连续。
/// journal_mode 会返回一行结果，必须走 query_row，不能用 execute。
fn open_connection(app: &tauri::AppHandle, name: &str) -> Result<Connection, String> {
    let path = db_path(app, name)?;
    let conn = Connection::open(path).map_err(|error| format!("DB_OPEN_FAILED: {error}"))?;
    // busy_timeout：主窗口与悬浮窗各有独立连接，WAL 下写-写相遇时排队而不是直接报错。
    conn.execute_batch(
        "PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;",
    )
    .map_err(|error| format!("DB_PRAGMA_FAILED: {error}"))?;
    let _: String = conn
        .query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))
        .map_err(|error| format!("DB_WAL_FAILED: {error}"))?;
    Ok(conn)
}

/// 每个窗口一条连接：多窗口共用一条连接时，A 的 BEGIN 和 B 的 BEGIN 会互相穿插。
fn connection_key(webview: &tauri::Webview, name: &str) -> String {
    format!("{}::{name}", webview.label())
}

fn with_connection<T>(
    app: &tauri::AppHandle,
    state: &DbState,
    webview: &tauri::Webview,
    name: &str,
    run: impl FnOnce(&Connection) -> Result<T, String>,
) -> Result<T, String> {
    let key = connection_key(webview, name);
    let mut conns = state
        .conns
        .lock()
        .map_err(|error| format!("DB_LOCK_FAILED: {error}"))?;
    if !conns.contains_key(&key) {
        let conn = open_connection(app, name)?;
        conns.insert(key.clone(), conn);
    }
    let conn = conns
        .get(&key)
        .ok_or_else(|| "DB_CONNECTION_MISSING".to_string())?;
    run(conn)
}

fn value_to_json(value: rusqlite::types::ValueRef<'_>) -> Value {
    use rusqlite::types::ValueRef;
    match value {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(number) => Value::Number(Number::from(number)),
        ValueRef::Real(number) => Number::from_f64(number)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        ValueRef::Text(text) => Value::String(String::from_utf8_lossy(text).into_owned()),
        ValueRef::Blob(bytes) => Value::String(base64::engine::general_purpose::STANDARD.encode(bytes)),
    }
}

fn row_to_json(row: &rusqlite::Row<'_>, names: &[String]) -> rusqlite::Result<Value> {
    let mut map = Map::with_capacity(names.len());
    for (index, name) in names.iter().enumerate() {
        map.insert(name.clone(), value_to_json(row.get_ref(index)?));
    }
    Ok(Value::Object(map))
}

#[tauri::command]
fn db_exec(
    app: tauri::AppHandle,
    state: tauri::State<'_, DbState>,
    webview: tauri::Webview,
    name: String,
    sql: String,
    params: Vec<Value>,
) -> Result<(), String> {
    with_connection(&app, &state, &webview, &name, |conn| {
        // SCHEMA_V1 等建库脚本是多条语句，必须走 execute_batch；
        // BEGIN / COMMIT / 单条 DDL 仍走 prepare + execute，避免批量执行器影响事务边界。
        let trimmed = sql.trim();
        let semicolons = trimmed.matches(';').count();
        let multi =
            semicolons > if trimmed.ends_with(';') { 1 } else { 0 };
        if params.is_empty() && multi {
            conn.execute_batch(&sql)
                .map_err(|error| format!("DB_EXEC_FAILED: {error}"))?;
            return Ok(());
        }
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|error| format!("DB_PREPARE_FAILED: {error}"))?;
        stmt.execute(rusqlite::params_from_iter(to_values(params)))
            .map_err(|error| format!("DB_EXEC_FAILED: {error}"))?;
        Ok(())
    })
}

#[tauri::command]
fn db_all(
    app: tauri::AppHandle,
    state: tauri::State<'_, DbState>,
    webview: tauri::Webview,
    name: String,
    sql: String,
    params: Vec<Value>,
) -> Result<Vec<Value>, String> {
    with_connection(&app, &state, &webview, &name, |conn| {
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|error| format!("DB_PREPARE_FAILED: {error}"))?;
        let names: Vec<String> = stmt
            .column_names()
            .iter()
            .map(|name| name.to_string())
            .collect();
        let mut rows = stmt
            .query(rusqlite::params_from_iter(to_values(params)))
            .map_err(|error| format!("DB_QUERY_FAILED: {error}"))?;
        let mut result = Vec::new();
        while let Some(row) = rows
            .next()
            .map_err(|error| format!("DB_STEP_FAILED: {error}"))?
        {
            result.push(
                row_to_json(row, &names).map_err(|error| format!("DB_ROW_FAILED: {error}"))?,
            );
        }
        Ok(result)
    })
}

#[tauri::command]
fn db_get(
    app: tauri::AppHandle,
    state: tauri::State<'_, DbState>,
    webview: tauri::Webview,
    name: String,
    sql: String,
    params: Vec<Value>,
) -> Result<Vec<Value>, String> {
    db_all(app, state, webview, name, sql, params)
}

#[tauri::command]
fn db_close(
    app: tauri::AppHandle,
    state: tauri::State<'_, DbState>,
    webview: tauri::Webview,
    name: String,
) -> Result<(), String> {
    let _ = &app;
    let key = connection_key(&webview, &name);
    let mut conns = state
        .conns
        .lock()
        .map_err(|error| format!("DB_LOCK_FAILED: {error}"))?;
    if let Some(conn) = conns.remove(&key) {
        conn.close()
            .map_err(|(_, error)| format!("DB_CLOSE_FAILED: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
fn db_bytes(
    app: tauri::AppHandle,
    state: tauri::State<'_, DbState>,
    name: String,
) -> Result<u64, String> {
    drop(state);
    let path = db_path(&app, &name)?;
    let mut total = 0_u64;
    for candidate in [path.clone(), PathBuf::from(format!("{}-wal", path.display()))] {
        if let Ok(meta) = std::fs::metadata(candidate) {
            total += meta.len();
        }
    }
    Ok(total)
}

#[tauri::command]
fn file_read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|error| format!("FILE_READ_FAILED: {error}"))
}

#[tauri::command]
fn file_write_text(path: String, text: String) -> Result<(), String> {
    std::fs::write(path, text).map_err(|error| format!("FILE_WRITE_FAILED: {error}"))
}

#[tauri::command]
fn file_read_base64(path: String) -> Result<Value, String> {
    let bytes = std::fs::read(&path).map_err(|error| format!("FILE_READ_FAILED: {error}"))?;
    let mime = match std::path::Path::new(&path)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "image/jpeg",
    };
    let mut map = Map::new();
    map.insert(
        "base64".to_string(),
        Value::String(base64::engine::general_purpose::STANDARD.encode(bytes)),
    );
    map.insert("mime".to_string(), Value::String(mime.to_string()));
    Ok(Value::Object(map))
}

#[cfg(windows)]
fn set_process_app_id(app_id: &str) {
    let wide: Vec<u16> = app_id.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(wide.as_ptr());
    }
}

#[cfg(windows)]
fn register_notification_identity(app_id: &str, display_name: &str) {
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let path = format!(r"Software\Classes\AppUserModelId\{app_id}");
    if let Ok((key, _)) = hkcu.create_subkey(&path) {
        let _ = key.set_value("DisplayName", &display_name);
        if let Ok(exe) = std::env::current_exe() {
            let icon = format!("file:///{}", exe.display().to_string().replace('\\', "/"));
            let _ = key.set_value("IconUri", &icon);
        }
    }
}

/// Windows 通知必须带自己的 AppUserModelID，否则 notify-rust 会退回 PowerShell 的
/// 身份，通知卡片就会显示成「Windows PowerShell」。开发态也注册一次，安装包则由
/// NSIS 的快捷方式注册同一个 AUMID。
#[tauri::command]
fn notify_desktop(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        let app_id = app.config().identifier.clone();
        let display_name = app
            .config()
            .product_name
            .clone()
            .unwrap_or_else(|| "ListDungeon".to_string());
        register_notification_identity(&app_id, &display_name);
        tauri_winrt_notification::Toast::new(&app_id)
            .title(&title)
            .text1(&body)
            .show()
            .map_err(|error| format!("NOTIFY_FAILED: {error}"))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, title, body);
        Err("NOTIFY_UNSUPPORTED".to_string())
    }
}

const QUEST_WIDGET_LABEL: &str = "quest-widget";

/// 桌面待办悬浮窗：首次点击创建在右上角，之后只切换显示/隐藏。
/// 独立窗口始终置顶、不进任务栏、无系统边框，透明度由页面 CSS 控制。
///
/// 必须声明为 async：同步命令在 WebView 主线程执行，而 `is_visible` / `primary_monitor`
/// 会向事件循环发消息并阻塞等待，在主线程上调用会直接卡死整个应用。
#[tauri::command]
async fn toggle_quest_widget(app: tauri::AppHandle) -> Result<bool, String> {
    if let Some(window) = app.get_webview_window(QUEST_WIDGET_LABEL) {
        let visible = window
            .is_visible()
            .map_err(|error| format!("WIDGET_VISIBILITY_FAILED: {error}"))?;
        if visible {
            window
                .hide()
                .map_err(|error| format!("WIDGET_HIDE_FAILED: {error}"))?;
            return Ok(false);
        }
        window
            .show()
            .map_err(|error| format!("WIDGET_SHOW_FAILED: {error}"))?;
        window
            .set_focus()
            .map_err(|error| format!("WIDGET_FOCUS_FAILED: {error}"))?;
        return Ok(true);
    }

    let window = tauri::WebviewWindowBuilder::new(
        &app,
        QUEST_WIDGET_LABEL,
        tauri::WebviewUrl::App("widget.html".into()),
    )
    .title("ListDungeon 待办")
    .inner_size(360.0, 560.0)
    .min_inner_size(300.0, 360.0)
    .resizable(true)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .visible(false)
    .build()
    .map_err(|error| format!("WIDGET_CREATE_FAILED: {error}"))?;

    if let Ok(Some(monitor)) = window.primary_monitor() {
        let scale = monitor.scale_factor();
        let monitor_size = monitor.size();
        let monitor_pos = monitor.position();
        let width = (360.0 * scale) as i32;
        let margin = (18.0 * scale) as i32;
        let top = (56.0 * scale) as i32;
        let x = monitor_pos.x + monitor_size.width as i32 - width - margin;
        let y = monitor_pos.y + top;
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }

    window
        .show()
        .map_err(|error| format!("WIDGET_SHOW_FAILED: {error}"))?;
    window
        .set_focus()
        .map_err(|error| format!("WIDGET_FOCUS_FAILED: {error}"))?;
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(windows)]
            {
                let app_id = app.config().identifier.clone();
                let display_name = app
                    .config()
                    .product_name
                    .clone()
                    .unwrap_or_else(|| "ListDungeon".to_string());
                set_process_app_id(&app_id);
                register_notification_identity(&app_id, &display_name);
            }
            Ok(())
        })
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // 悬浮窗的位置由前端 localStorage 记忆，避免“上次是隐藏状态”时又被恢复成隐藏
                .with_denylist(&[QUEST_WIDGET_LABEL])
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(DbState::default())
        .invoke_handler(tauri::generate_handler![
            db_exec,
            db_all,
            db_get,
            db_close,
            db_bytes,
            file_read_text,
            file_write_text,
            file_read_base64,
            notify_desktop,
            toggle_quest_widget
        ])
        .run(tauri::generate_context!())
        .expect("error while running ListDungeon");
}
