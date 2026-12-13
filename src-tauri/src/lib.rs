use base64::Engine;
use rusqlite::types::Value as SqlValue;

mod ai_api;
mod ai_client;
mod asr_local;
mod asr_stream;
mod download;
mod recording;
mod secret;
use rusqlite::Connection;
use serde_json::{Map, Number, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{
    GlobalShortcutExt, Modifiers, Shortcut, ShortcutEvent, ShortcutState,
};
use tauri_plugin_updater::UpdaterExt;
use url::Url;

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

/// action 名称 + 默认组合键。action 同时是配置文件里 JSON 的键。
const SHORTCUT_ACTIONS: [(&str, &str); 6] = [
    ("main", "Ctrl+Alt+L"),
    ("widget", "Ctrl+Alt+W"),
    ("task_switcher", "Ctrl+Alt+T"),
    ("note_switcher", "Ctrl+Alt+N"),
    ("focus_toggle", "Ctrl+Alt+P"),
    ("focus_finish", "Ctrl+Alt+Shift+P"),
];

#[derive(Clone, serde::Serialize)]
struct ShortcutStatus {
    action: String,
    keys: String,
    ok: bool,
}

#[derive(Default)]
struct ShortcutRegistry {
    /// action -> 组合键字符串（用户改过就存用户的值）
    config: HashMap<String, String>,
    /// 注册成功的快捷键 id -> action，按键事件按 id 反查
    ids: HashMap<u32, String>,
    /// 供设置页展示注册结果，顺序与 SHORTCUT_ACTIONS 一致
    statuses: Vec<ShortcutStatus>,
    /// 设置页录制新组合键时暂停派发，否则按到已有组合会顺手触发动作
    suspended: bool,
}

struct SystemState {
    shortcuts: Mutex<ShortcutRegistry>,
    tray_show: Mutex<Option<MenuItem<tauri::Wry>>>,
    tray_hide: Mutex<Option<MenuItem<tauri::Wry>>>,
    tray_quit: Mutex<Option<MenuItem<tauri::Wry>>>,
    reminder_title: Mutex<String>,
    reminder_sound: Mutex<bool>,
    reminder_open: Mutex<String>,
    switcher_mode: Mutex<String>,
}

impl Default for SystemState {
    fn default() -> Self {
        Self {
            shortcuts: Mutex::new(ShortcutRegistry::default()),
            tray_show: Mutex::new(None),
            tray_hide: Mutex::new(None),
            tray_quit: Mutex::new(None),
            reminder_title: Mutex::new("任务提醒".to_string()),
            reminder_sound: Mutex::new(true),
            reminder_open: Mutex::new("打开待办".to_string()),
            switcher_mode: Mutex::new("tasks".to_string()),
        }
    }
}

const MAIN_WINDOW: &str = "main";
const REMINDER_EVENT: &str = "listdungeon-reminder-fired";
const OPEN_TASK_EVENT: &str = "listdungeon-open-task";
const UPDATE_PROGRESS_EVENT: &str = "listdungeon-update-progress";
const FOCUS_COMMAND_EVENT: &str = "listdungeon-focus-command";
const SWITCHER_MODE_EVENT: &str = "listdungeon-switcher-mode";
const REMINDER_META_KEY: &str = "reminder_notified_v1";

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
        // SCHEMA 等建库脚本是多条语句，必须走 execute_batch；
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

/// 结构迁移前的安全备份：VACUUM INTO 生成一致性快照（包含 WAL 中已提交的数据），
/// 备份失败时调用方会中止迁移。只保留最近 5 份，避免长期运行累积。
#[tauri::command]
fn db_backup(
    app: tauri::AppHandle,
    name: String,
    from_version: i64,
    to_version: i64,
) -> Result<String, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("APP_DATA_DIR_UNAVAILABLE: {error}"))?
        .join("backups");
    std::fs::create_dir_all(&dir).map_err(|error| format!("BACKUP_DIR_FAILED: {error}"))?;
    let stamp = unix_ms();
    let mut target = dir.join(format!(
        "{name}-pre-migrate-v{to_version}-from-v{from_version}-{stamp}.db"
    ));
    // 同一毫秒内连续调用时避免撞名（VACUUM INTO 不会覆盖已存在的文件）。
    let mut suffix = 0_u32;
    while target.exists() {
        suffix += 1;
        target = dir.join(format!(
            "{name}-pre-migrate-v{to_version}-from-v{from_version}-{stamp}-{suffix}.db"
        ));
    }
    let target_text = target.to_string_lossy().to_string();
    {
        let conn = open_connection(&app, &name)?;
        conn.execute("VACUUM INTO ?1", rusqlite::params![target_text.clone()])
            .map_err(|error| format!("DB_BACKUP_FAILED: {error}"))?;
    }
    prune_db_backups(&dir, &name, 5);
    Ok(target_text)
}

fn prune_db_backups(dir: &Path, name: &str, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let prefix = format!("{name}-pre-migrate-");
    let mut files: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let file_name = path.file_name()?.to_string_lossy().to_string();
            if !file_name.starts_with(&prefix) || !file_name.ends_with(".db") {
                return None;
            }
            let modified = entry.metadata().ok()?.modified().ok()?;
            Some((modified, path))
        })
        .collect();
    files.sort_by_key(|(modified, _)| *modified);
    while files.len() > keep {
        let (_, path) = files.remove(0);
        let _ = std::fs::remove_file(path);
    }
}

#[derive(serde::Serialize)]
struct WebDavResponse {
    status: u16,
    body: String,
    etag: Option<String>,
}

/// WebDAV 请求必须走 Rust：WebView 的 fetch 会被 CORS 拦截，
/// 而且 PROPFIND / MKCOL 本来就不是浏览器允许的简单请求。
#[allow(deprecated)]
#[tauri::command]
async fn webdav_request(
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    username: Option<String>,
    password: Option<String>,
) -> Result<WebDavResponse, String> {
    // 与更新插件共用 ring，避免再引入一套 aws-lc / cmake 构建链。
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|error| format!("WEBDAV_CLIENT_FAILED: {error}"))?;
    let method = reqwest::Method::from_bytes(method.as_bytes())
        .map_err(|error| format!("WEBDAV_METHOD_INVALID: {error}"))?;

    let mut request = client.request(method, &url);
    for (name, value) in headers {
        request = request.header(name, value);
    }
    if let Some(username) = username {
        request = request.basic_auth(username, password);
    }
    if let Some(body) = body {
        request = request.body(body);
    }

    let response = request
        .send()
        .await
        .map_err(|error| format!("WEBDAV_REQUEST_FAILED: {error}"))?;
    let status = response.status().as_u16();
    let etag = response
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let body = response
        .text()
        .await
        .map_err(|error| format!("WEBDAV_BODY_FAILED: {error}"))?;
    Ok(WebDavResponse { status, body, etag })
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
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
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
fn register_notification_identity(app_id: &str, display_name: &str, icon: Option<&Path>) {
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let path = format!(r"Software\Classes\AppUserModelId\{app_id}");
    if let Ok((key, _)) = hkcu.create_subkey(&path) {
        let _ = key.set_value("DisplayName", &display_name);
        // IconUri 必须是真实图片文件；指向 exe 时 Windows 会退回空白占位图。
        if let Some(icon) = icon {
            let uri = format!("file:///{}", icon.display().to_string().replace('\\', "/"));
            let _ = key.set_value("IconUri", &uri);
        }
    }
}

/// Toast 的图标必须是绝对路径的图片文件，这里把打包进可执行文件的 PNG 落到缓存目录。
#[cfg(windows)]
fn toast_icon_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_cache_dir().ok()?.join("notifications");
    if std::fs::create_dir_all(&dir).is_err() {
        return None;
    }
    let path = dir.join("listdungeon-toast.png");
    if !path.exists() {
        std::fs::write(&path, include_bytes!("../icons/128x128.png")).ok()?;
    }
    Some(path)
}

#[cfg(windows)]
fn clean_legacy_uri_scheme() {
    // 旧版本用 listdungeon:// 协议打开任务，会额外拉起一个进程（调试构建还会闪控制台）。
    // 现在改为 Toast 进程内激活，清掉遗留的协议注册。
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(r"Software\Classes\listdungeon");
}

#[cfg(windows)]
static ACTIVE_TOASTS: Mutex<Vec<windows::UI::Notifications::ToastNotification>> =
    Mutex::new(Vec::new());

fn open_task_in_main(app: &tauri::AppHandle, task_id: &str) {
    show_main_window(app);
    let _ = app.emit(
        OPEN_TASK_EVENT,
        serde_json::json!({ "taskId": task_id }),
    );
}

#[cfg(windows)]
fn escape_toast_xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// Windows 通知必须带自己的 AppUserModelID，否则 notify-rust 会退回 PowerShell 的
/// 身份，通知卡片就会显示成「Windows PowerShell」。开发态也注册一次，安装包则由
/// NSIS 的快捷方式注册同一个 AUMID。
///
/// 提醒使用 reminder 场景常驻；Windows 要求 reminder 必须至少有一个按钮，
/// 因此这里用系统自带的「关闭 / Dismiss」按钮（由系统本地化），而不是自绘按钮。
#[tauri::command]
fn notify_desktop(
    app: tauri::AppHandle,
    title: String,
    body: String,
    sound: Option<bool>,
    persistent: Option<bool>,
    task_id: Option<String>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::{IInspectable, Interface, HSTRING};
        use windows::Data::Xml::Dom::XmlDocument;
        use windows::Foundation::TypedEventHandler;
        use windows::UI::Notifications::{
            ToastActivatedEventArgs, ToastNotification, ToastNotificationManager,
        };

        let app_id = app.config().identifier.clone();
        let display_name = app
            .config()
            .product_name
            .clone()
            .unwrap_or_else(|| "ListDungeon".to_string());
        let icon = toast_icon_path(&app);
        register_notification_identity(&app_id, &display_name, icon.as_deref());

        let persistent = persistent.unwrap_or(false);
        let sound = sound.unwrap_or(true);
        let audio = if !sound {
            r#"<audio silent="true"/>"#.to_string()
        } else if persistent {
            // 提醒使用系统闹钟铃声并循环，直到用户关闭通知。
            r#"<audio src="ms-winsoundevent:Notification.Looping.Alarm" loop="true"/>"#
                .to_string()
        } else {
            r#"<audio src="ms-winsoundevent:Notification.Default"/>"#.to_string()
        };
        let scenario = if persistent {
            r#" scenario="reminder""#
        } else {
            ""
        };
        let task_id = task_id.filter(|id| !id.is_empty());
        // 点通知正文也能打开任务；点击由进程内 Activated 事件处理，不再拉起新进程。
        let launch = if persistent {
            task_id
                .as_deref()
                .map(|id| format!(r#" launch="open:{}""#, escape_toast_xml(id)))
                .unwrap_or_default()
        } else {
            String::new()
        };
        let actions = if persistent {
            // 提醒里放「打开待办」按钮；同时保留系统自带的关闭按钮，
            // 确保 Windows 始终把 reminder 当成常驻提醒处理。
            match task_id.as_deref() {
                Some(task_id) => format!(
                    r#"<actions><action content="{}" arguments="open:{}"/><action content="" arguments="dismiss" activationType="system"/></actions>"#,
                    escape_toast_xml(&current_reminder_open(&app)),
                    escape_toast_xml(task_id),
                ),
                None => {
                    r#"<actions><action content="" arguments="dismiss" activationType="system"/></actions>"#
                        .to_string()
                }
            }
        } else {
            String::new()
        };
        let icon_xml = icon
            .as_deref()
            .map(|path| {
                let uri = escape_toast_xml(
                    &format!("file:///{}", path.display().to_string().replace('\\', "/")),
                );
                format!(
                    r#"<image placement="appLogoOverride" hint-crop="circle" src="{uri}" alt="{}"/>"#,
                    escape_toast_xml(&display_name)
                )
            })
            .unwrap_or_default();

        let xml = format!(
            r#"<toast duration="long"{scenario}{launch}><visual><binding template="ToastGeneric">{icon_xml}<text>{title}</text><text>{body}</text></binding></visual>{audio}{actions}</toast>"#,
            title = escape_toast_xml(&title),
            body = escape_toast_xml(&body),
        );

        let doc = XmlDocument::new().map_err(|error| format!("NOTIFY_XML_FAILED: {error}"))?;
        doc.LoadXml(&HSTRING::from(xml))
            .map_err(|error| format!("NOTIFY_XML_FAILED: {error}"))?;
        let toast = ToastNotification::CreateToastNotification(&doc)
            .map_err(|error| format!("NOTIFY_BUILD_FAILED: {error}"))?;
        // 桌面应用只要进程还活着就能收到进程内 Activated；这样点按钮/正文都不必
        // 通过协议再拉起一个进程（调试构建会闪控制台）。
        let activated_app = app.clone();
        let handler =
            TypedEventHandler::<ToastNotification, IInspectable>::new(move |sender, args| {
                if let Some(sender) = sender.as_ref() {
                    if let Ok(mut store) = ACTIVE_TOASTS.lock() {
                        store.retain(|toast| toast != sender);
                    }
                }
                if let Some(args) = args.as_ref() {
                    if let Ok(args) = args.cast::<ToastActivatedEventArgs>() {
                        if let Ok(arguments) = args.Arguments() {
                            let arguments = arguments.to_string();
                            if let Some(task_id) = arguments.strip_prefix("open:") {
                                open_task_in_main(&activated_app, task_id);
                            }
                        }
                    }
                }
                Ok(())
            });
        toast
            .Activated(&handler)
            .map_err(|error| format!("NOTIFY_ACTIVATE_FAILED: {error}"))?;
        let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(
            app_id.as_str(),
        ))
        .map_err(|error| format!("NOTIFY_NOTIFIER_FAILED: {error}"))?;
        let result = notifier
            .Show(&toast)
            .map_err(|error| format!("NOTIFY_FAILED: {error}"));
        // ToastNotification 必须活到用户点击，否则进程内事件处理器会被释放。
        // 只保留最近几条，避免长期运行累积。
        if let Ok(mut store) = ACTIVE_TOASTS.lock() {
            while store.len() >= 8 {
                store.remove(0);
            }
            store.push(toast);
        }
        std::thread::sleep(Duration::from_millis(10));
        result
    }
    #[cfg(not(windows))]
    {
        let _ = (app, title, body, sound, persistent, task_id);
        Err("NOTIFY_UNSUPPORTED".to_string())
    }
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_main_window_async(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
            if window.is_visible().unwrap_or(false) {
                let _ = window.hide();
            } else {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    });
}

fn toggle_widget_async(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let _ = toggle_quest_widget(app).await;
    });
}

fn toggle_task_switcher_async(app: tauri::AppHandle, mode: &'static str) {
    tauri::async_runtime::spawn(async move {
        let _ = toggle_task_switcher(app, mode).await;
    });
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "打开主窗口", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "隐藏到托盘", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 ListDungeon", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &hide, &quit])?;

    let state = app.state::<SystemState>();
    if let Ok(mut slot) = state.tray_show.lock() {
        *slot = Some(show);
    }
    if let Ok(mut slot) = state.tray_hide.lock() {
        *slot = Some(hide);
    }
    if let Ok(mut slot) = state.tray_quit.lock() {
        *slot = Some(quit);
    }

    let icon = match app.default_window_icon() {
        Some(icon) => icon.clone(),
        None => return Ok(()),
    };

    TrayIconBuilder::with_id("listdungeon-tray")
        .icon(icon)
        .tooltip("ListDungeon")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "hide" => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                    let _ = window.hide();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window_async(tray.app_handle().clone());
            }
        })
        .build(app)?;
    Ok(())
}

fn default_shortcut_config() -> HashMap<String, String> {
    SHORTCUT_ACTIONS
        .iter()
        .map(|(action, keys)| (action.to_string(), keys.to_string()))
        .collect()
}

fn shortcut_config_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("shortcuts.json"))
}

/// 配置文件缺失、损坏或含非法组合时逐项回退到默认值，不让一条坏数据废掉全部快捷键。
fn load_shortcut_config(app: &tauri::AppHandle) -> HashMap<String, String> {
    let mut config = default_shortcut_config();
    let Some(path) = shortcut_config_path(app) else {
        return config;
    };
    let Ok(text) = std::fs::read_to_string(path) else {
        return config;
    };
    let Ok(saved) = serde_json::from_str::<HashMap<String, String>>(&text) else {
        return config;
    };
    for (action, keys) in saved {
        if config.contains_key(&action) && Shortcut::from_str(keys.trim()).is_ok() {
            config.insert(action, keys.trim().to_string());
        }
    }
    config
}

fn save_shortcut_config(
    app: &tauri::AppHandle,
    config: &HashMap<String, String>,
) -> Result<(), String> {
    let path = shortcut_config_path(app).ok_or_else(|| "APP_DATA_DIR_UNAVAILABLE".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| format!("CREATE_DIR_FAILED: {error}"))?;
    }
    let text =
        serde_json::to_string_pretty(config).map_err(|error| format!("SERIALIZE_FAILED: {error}"))?;
    std::fs::write(&path, text).map_err(|error| format!("WRITE_FAILED: {error}"))
}

/// 注册全部快捷键并刷新状态；调用方持有 registry 锁。
fn register_all_shortcuts(app: &tauri::AppHandle, registry: &mut ShortcutRegistry) {
    for (action, _) in SHORTCUT_ACTIONS {
        let keys = registry
            .config
            .get(action)
            .cloned()
            .unwrap_or_default();
        let mut status = ShortcutStatus {
            action: action.to_string(),
            keys: keys.clone(),
            ok: false,
        };
        match Shortcut::from_str(&keys) {
            Ok(shortcut) => match app.global_shortcut().register(shortcut) {
                Ok(()) => {
                    registry.ids.insert(shortcut.id(), action.to_string());
                    status.ok = true;
                }
                Err(error) => eprintln!("[shortcut] 注册 {keys} 失败: {error}"),
            },
            Err(error) => eprintln!("[shortcut] 解析 {keys} 失败: {error}"),
        }
        registry.statuses.push(status);
    }
}

fn setup_shortcuts(app: &tauri::App) -> tauri::Result<()> {
    if let Err(error) = app.handle().plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app: &tauri::AppHandle, shortcut: &Shortcut, event: ShortcutEvent| {
                if event.state() != ShortcutState::Pressed {
                    return;
                }
                let state = app.state::<SystemState>();
                let action = state
                    .shortcuts
                    .lock()
                    .ok()
                    .filter(|registry| !registry.suspended)
                    .and_then(|registry| registry.ids.get(&shortcut.id()).cloned());
                match action.as_deref() {
                    Some("main") => toggle_main_window_async(app.clone()),
                    Some("widget") => toggle_widget_async(app.clone()),
                    Some("task_switcher") => toggle_task_switcher_async(app.clone(), "tasks"),
                    Some("note_switcher") => toggle_task_switcher_async(app.clone(), "notes"),
                    Some("focus_toggle") => {
                        let _ = app.emit_to(
                            MAIN_WINDOW,
                            FOCUS_COMMAND_EVENT,
                            serde_json::json!({ "command": "toggle" }),
                        );
                    }
                    Some("focus_finish") => {
                        let _ = app.emit_to(
                            MAIN_WINDOW,
                            FOCUS_COMMAND_EVENT,
                            serde_json::json!({ "command": "finish" }),
                        );
                    }
                    _ => {}
                }
            })
            .build(),
    ) {
        eprintln!("[shortcut] 插件初始化失败: {error}");
        return Ok(());
    }

    let mut registry = ShortcutRegistry {
        config: load_shortcut_config(app.handle()),
        ..Default::default()
    };
    register_all_shortcuts(app.handle(), &mut registry);
    if let Ok(mut slot) = app.state::<SystemState>().shortcuts.lock() {
        *slot = registry;
    }
    Ok(())
}

/// 统一校验，返回解析后的组合键；只允许带 Ctrl / Alt / Win 的组合，避免裸键抢占输入。
fn parse_shortcut_keys(keys: &str) -> Result<Shortcut, String> {
    let shortcut = Shortcut::from_str(keys.trim()).map_err(|_| "SHORTCUT_INVALID".to_string())?;
    if shortcut.mods & (Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER) == Modifiers::empty()
    {
        return Err("SHORTCUT_NEEDS_MODIFIER".to_string());
    }
    Ok(shortcut)
}

fn shortcut_statuses(state: &tauri::State<'_, SystemState>) -> Vec<ShortcutStatus> {
    state
        .shortcuts
        .lock()
        .map(|registry| registry.statuses.clone())
        .unwrap_or_default()
}

fn apply_shortcut_entry(
    app: &tauri::AppHandle,
    registry: &mut ShortcutRegistry,
    action: &str,
    keys: String,
    shortcut: Shortcut,
    registered: bool,
) {
    if registered {
        registry.ids.insert(shortcut.id(), action.to_string());
    }
    registry.config.insert(action.to_string(), keys.clone());
    if let Some(status) = registry.statuses.iter_mut().find(|row| row.action == action) {
        status.keys = keys;
        if registered {
            status.ok = true;
        }
    }
    let snapshot = registry.config.clone();
    if let Err(error) = save_shortcut_config(app, &snapshot) {
        eprintln!("[shortcut] 保存配置失败: {error}");
    }
}

#[tauri::command]
fn set_shortcut(
    app: tauri::AppHandle,
    state: tauri::State<'_, SystemState>,
    action: String,
    keys: String,
) -> Result<Vec<ShortcutStatus>, String> {
    let keys = keys.trim().to_string();
    let shortcut = parse_shortcut_keys(&keys)?;
    let mut registry = state
        .shortcuts
        .lock()
        .map_err(|_| "SHORTCUT_LOCK_FAILED".to_string())?;
    let Some(old_keys) = registry.config.get(&action).cloned() else {
        return Err("SHORTCUT_UNKNOWN_ACTION".to_string());
    };
    let duplicated = registry.config.iter().any(|(other, other_keys)| {
        other != &action
            && Shortcut::from_str(other_keys)
                .map(|parsed| parsed.id() == shortcut.id())
                .unwrap_or(false)
    });
    if duplicated {
        return Err("SHORTCUT_DUPLICATE".to_string());
    }
    let old = Shortcut::from_str(&old_keys).ok();
    // 同一组合键只是换了写法时不能重复注册，直接落库。
    if old.map(|parsed| parsed.id()) == Some(shortcut.id()) {
        let registered = registry.ids.contains_key(&shortcut.id());
        apply_shortcut_entry(&app, &mut registry, &action, keys, shortcut, registered);
        return Ok(registry.statuses.clone());
    }

    // 先注册新键再退旧键：新键失败时旧绑定原样保留。
    if let Err(error) = app.global_shortcut().register(shortcut) {
        return Err(format!("SHORTCUT_TAKEN: {error}"));
    }
    if let Some(old) = old {
        if registry.ids.remove(&old.id()).is_some() {
            let _ = app.global_shortcut().unregister(old);
        }
    }
    apply_shortcut_entry(&app, &mut registry, &action, keys, shortcut, true);
    Ok(registry.statuses.clone())
}

#[tauri::command]
fn reset_shortcuts(
    app: tauri::AppHandle,
    state: tauri::State<'_, SystemState>,
) -> Result<Vec<ShortcutStatus>, String> {
    let mut registry = state
        .shortcuts
        .lock()
        .map_err(|_| "SHORTCUT_LOCK_FAILED".to_string())?;
    let _ = app.global_shortcut().unregister_all();
    registry.ids.clear();
    registry.statuses.clear();
    registry.config = default_shortcut_config();
    register_all_shortcuts(&app, &mut registry);
    let snapshot = registry.config.clone();
    if let Err(error) = save_shortcut_config(&app, &snapshot) {
        eprintln!("[shortcut] 保存配置失败: {error}");
    }
    Ok(registry.statuses.clone())
}

/// 设置页录制新组合键期间暂停派发，避免按到已有组合时顺手把窗口藏起来。
#[tauri::command]
fn set_shortcut_recording(
    state: tauri::State<'_, SystemState>,
    recording: bool,
) -> Result<(), String> {
    let mut registry = state
        .shortcuts
        .lock()
        .map_err(|_| "SHORTCUT_LOCK_FAILED".to_string())?;
    registry.suspended = recording;
    Ok(())
}

fn unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn read_reminder_marks(conn: &Connection) -> serde_json::Map<String, Value> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM meta WHERE key = ?1",
            rusqlite::params![REMINDER_META_KEY],
            |row| row.get(0),
        )
        .ok();
    raw.and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn reminder_tick(app: &tauri::AppHandle, conn: &Connection) -> Result<(), String> {
    let has_meta: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'meta'",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);
    if has_meta == 0 {
        return Ok(());
    }

    let now = unix_ms();
    let from = now - 10 * 60_000;
    let rows: Vec<(String, String, i64)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, title, remind_at FROM task
                 WHERE deleted_at IS NULL AND status = 'open'
                   AND remind_at IS NOT NULL
                   AND remind_at <= ?1 AND remind_at >= ?2
                 ORDER BY remind_at ASC LIMIT 50",
            )
            .map_err(|error| format!("REMINDER_PREPARE_FAILED: {error}"))?;
        let mapped = stmt
            .query_map(rusqlite::params![now, from], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, i64>(2)?))
            })
            .map_err(|error| format!("REMINDER_QUERY_FAILED: {error}"))?;
        mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("REMINDER_STEP_FAILED: {error}"))?
    };
    if rows.is_empty() {
        return Ok(());
    }

    let mut marks = read_reminder_marks(conn);
    let mut changed = false;
    for (task_id, title, remind_at) in rows {
        let key = format!("{task_id}:{remind_at}");
        if marks.contains_key(&key) {
            continue;
        }
        marks.insert(key, Value::from(now));
        changed = true;
        let _ = notify_desktop(
            app.clone(),
            current_reminder_title(app),
            title.clone(),
            Some(current_reminder_sound(app)),
            Some(true),
            Some(task_id.clone()),
        );
        let _ = app.emit(
            REMINDER_EVENT,
            serde_json::json!({
                "taskId": task_id,
                "title": title,
                "remindAt": remind_at,
            }),
        );
    }

    if !changed {
        return Ok(());
    }

    let cutoff = now - 7 * 24 * 60 * 60_000;
    let stale: Vec<String> = marks
        .iter()
        .filter(|(_, value)| value.as_i64().map(|at| at < cutoff).unwrap_or(true))
        .map(|(key, _)| key.clone())
        .collect();
    for key in stale {
        marks.remove(&key);
    }

    let json = Value::Object(marks).to_string();
    conn.execute(
        "INSERT INTO meta(key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![REMINDER_META_KEY, json],
    )
    .map_err(|error| format!("REMINDER_META_WRITE_FAILED: {error}"))?;
    Ok(())
}

fn start_reminder_scheduler(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let db_name = if cfg!(debug_assertions) {
            "listdungeon-mock"
        } else {
            "listdungeon"
        };
        let mut conn: Option<Connection> = None;
        loop {
            if conn.is_none() {
                match open_connection(&app, db_name) {
                    Ok(opened) => conn = Some(opened),
                    Err(error) => eprintln!("[reminder] 打开数据库失败: {error}"),
                }
            }
            if let Some(connection) = conn.as_ref() {
                if let Err(error) = reminder_tick(&app, connection) {
                    eprintln!("[reminder] 检查提醒失败: {error}");
                }
            }
            std::thread::sleep(Duration::from_secs(20));
        }
    });
}

#[derive(serde::Serialize)]
struct SystemInfo {
    version: String,
    shortcuts: Vec<ShortcutStatus>,
}

#[tauri::command]
fn system_info(app: tauri::AppHandle, state: tauri::State<'_, SystemState>) -> SystemInfo {
    SystemInfo {
        version: app.package_info().version.to_string(),
        shortcuts: shortcut_statuses(&state),
    }
}

fn set_menu_text(
    slot: &Mutex<Option<MenuItem<tauri::Wry>>>,
    text: &str,
) -> Result<(), String> {
    let guard = slot
        .lock()
        .map_err(|_| "UI_TEXT_LOCK_FAILED".to_string())?;
    if let Some(item) = guard.as_ref() {
        item.set_text(text.to_string())
            .map_err(|error| format!("UI_TEXT_SET_FAILED: {error}"))?;
    }
    Ok(())
}

/// 前端切换语言/普通模式时同步原生菜单、窗口标题和提醒标题。
#[tauri::command]
fn set_ui_texts(
    app: tauri::AppHandle,
    tray_show: String,
    tray_hide: String,
    tray_quit: String,
    reminder_title: String,
    reminder_open: String,
    widget_title: String,
    switcher_title: String,
) -> Result<(), String> {
    let state = app.state::<SystemState>();
    set_menu_text(&state.tray_show, &tray_show)?;
    set_menu_text(&state.tray_hide, &tray_hide)?;
    set_menu_text(&state.tray_quit, &tray_quit)?;
    if let Ok(mut title) = state.reminder_title.lock() {
        *title = reminder_title;
    }
    if let Ok(mut open) = state.reminder_open.lock() {
        *open = reminder_open;
    }
    if let Some(window) = app.get_webview_window(QUEST_WIDGET_LABEL) {
        let _ = window.set_title(&widget_title);
    }
    if let Some(window) = app.get_webview_window(TASK_SWITCHER_LABEL) {
        let _ = window.set_title(&switcher_title);
    }
    Ok(())
}

fn current_reminder_title(app: &tauri::AppHandle) -> String {
    app.state::<SystemState>()
        .reminder_title
        .lock()
        .map(|title| title.clone())
        .unwrap_or_else(|_| "任务提醒".to_string())
}

fn current_reminder_sound(app: &tauri::AppHandle) -> bool {
    app.state::<SystemState>()
        .reminder_sound
        .lock()
        .map(|sound| *sound)
        .unwrap_or(true)
}

fn current_reminder_open(app: &tauri::AppHandle) -> String {
    app.state::<SystemState>()
        .reminder_open
        .lock()
        .map(|label| label.clone())
        .unwrap_or_else(|_| "打开待办".to_string())
}

/// 前端设置页切换「提醒时响铃」时同步给后台提醒线程。
#[tauri::command]
fn set_reminder_sound(app: tauri::AppHandle, sound: bool) -> Result<(), String> {
    if let Ok(mut slot) = app.state::<SystemState>().reminder_sound.lock() {
        *slot = sound;
    }
    Ok(())
}

#[tauri::command]
async fn check_update(
    app: tauri::AppHandle,
    endpoint: String,
) -> Result<Option<Value>, String> {
    let url = Url::parse(endpoint.trim())
        .map_err(|error| format!("UPDATE_ENDPOINT_INVALID: {error}"))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|error| format!("UPDATE_ENDPOINT_REJECTED: {error}"))?
        .build()
        .map_err(|error| format!("UPDATE_BUILD_FAILED: {error}"))?;
    let update = updater
        .check()
        .await
        .map_err(|error| format!("UPDATE_CHECK_FAILED: {error}"))?;
    Ok(update.map(|update| {
        serde_json::json!({
            "version": update.version,
            "currentVersion": update.current_version,
            "notes": update.body,
            "date": update.date.map(|date| date.to_string()),
        })
    }))
}

#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    endpoint: String,
) -> Result<(), String> {
    let url = Url::parse(endpoint.trim())
        .map_err(|error| format!("UPDATE_ENDPOINT_INVALID: {error}"))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|error| format!("UPDATE_ENDPOINT_REJECTED: {error}"))?
        .build()
        .map_err(|error| format!("UPDATE_BUILD_FAILED: {error}"))?;
    let update = updater
        .check()
        .await
        .map_err(|error| format!("UPDATE_CHECK_FAILED: {error}"))?;
    let Some(update) = update else {
        return Ok(());
    };
    let handle = app.clone();
    update
        .download_and_install(
            move |chunk_length, content_length| {
                let _ = handle.emit(
                    UPDATE_PROGRESS_EVENT,
                    serde_json::json!({
                        "chunk": chunk_length,
                        "total": content_length,
                    }),
                );
            },
            || {},
        )
        .await
        .map_err(|error| format!("UPDATE_INSTALL_FAILED: {error}"))?;
    app.restart()
}

const QUEST_WIDGET_LABEL: &str = "quest-widget";
const NOTE_WIDGET_LABEL: &str = "note-widget";
const TASK_SWITCHER_LABEL: &str = "task-switcher";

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
    .min_inner_size(300.0, 140.0)
    .resizable(false)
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

/// 桌面便签窗：每次调用创建一个独立 label 的窗口，因此可以同时打开多个。
/// 每个窗口默认置顶、无系统边框；置顶状态由前端按窗口 label 单独持久化。
#[tauri::command]
async fn open_note_widget(app: tauri::AppHandle, label: String) -> Result<bool, String> {
    let label = label.trim().to_string();
    let valid = label.starts_with("note-widget-")
        && label.len() <= 96
        && label
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !valid {
        return Err("NOTE_WIDGET_LABEL_INVALID".to_string());
    }

    if let Some(window) = app.get_webview_window(&label) {
        window
            .show()
            .map_err(|error| format!("NOTE_WIDGET_SHOW_FAILED: {error}"))?;
        window
            .set_focus()
            .map_err(|error| format!("NOTE_WIDGET_FOCUS_FAILED: {error}"))?;
        return Ok(true);
    }

    let open_count = app
        .webview_windows()
        .keys()
        .filter(|name| name.starts_with(NOTE_WIDGET_LABEL))
        .count();

    let window = tauri::WebviewWindowBuilder::new(
        &app,
        &label,
        tauri::WebviewUrl::App("note.html".into()),
    )
    .title("ListDungeon 便签")
    .inner_size(460.0, 620.0)
    .min_inner_size(320.0, 360.0)
    .resizable(true)
    .maximizable(true)
    .minimizable(true)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(false)
    .shadow(false)
    .background_color(tauri::utils::config::Color(253, 242, 184, 255))
    .visible(false)
    .build()
    .map_err(|error| format!("NOTE_WIDGET_CREATE_FAILED: {error}"))?;

    // 新窗口从右上角往下错开，避免多个便签完全叠在一起。
    if let Ok(Some(monitor)) = window.primary_monitor() {
        let scale = monitor.scale_factor();
        let monitor_size = monitor.size();
        let monitor_pos = monitor.position();
        let width = (460.0 * scale) as i32;
        let margin = (24.0 * scale) as i32;
        let step = (28.0 * scale) as i32;
        let index = (open_count % 8) as i32;
        let x = monitor_pos.x + monitor_size.width as i32 - width - margin - index * step;
        let y = monitor_pos.y + (58.0 * scale) as i32 + index * step;
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }

    // 窗口先保持隐藏，由前端在便签内容和颜色渲染完成后再 show。
    // 这里放一个兜底：前端脚本异常时 4 秒后仍然把窗口显示出来。
    let fallback_app = app.clone();
    let fallback_label = label.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(4000));
        if let Some(window) = fallback_app.get_webview_window(&fallback_label) {
            if !window.is_visible().unwrap_or(true) {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    });

    Ok(true)
}

/// 全屏任务切换器：首次按下全局快捷键时创建，之后只切换显示/隐藏。
/// 覆盖整个屏幕、无系统边框、不进任务栏；页面自己负责分类和搜索。
fn normalize_switcher_mode(mode: &str) -> &'static str {
    if mode == "notes" {
        "notes"
    } else {
        "tasks"
    }
}

fn switcher_title(mode: &str) -> &'static str {
    if mode == "notes" {
        "便签"
    } else {
        "切换任务"
    }
}

/// 存储当前模式并通知已存在的切换器窗口；首次创建时前端会再主动读一次。
fn publish_switcher_mode(app: &tauri::AppHandle, mode: &str) {
    let mode = normalize_switcher_mode(mode);
    if let Ok(mut slot) = app.state::<SystemState>().switcher_mode.lock() {
        *slot = mode.to_string();
    }
    let _ = app.emit_to(
        TASK_SWITCHER_LABEL,
        SWITCHER_MODE_EVENT,
        serde_json::json!({ "mode": mode }),
    );
}

#[tauri::command]
fn get_switcher_mode(app: tauri::AppHandle) -> String {
    app.state::<SystemState>()
        .switcher_mode
        .lock()
        .map(|mode| normalize_switcher_mode(&mode).to_string())
        .unwrap_or_else(|_| "tasks".to_string())
}

/// 前端用 Ctrl+Tab 切模式时同步状态，保证下次按快捷键能正确判断「切换」还是「隐藏」。
#[tauri::command]
fn set_switcher_mode(app: tauri::AppHandle, mode: String) {
    let mode = normalize_switcher_mode(&mode);
    if let Ok(mut slot) = app.state::<SystemState>().switcher_mode.lock() {
        *slot = mode.to_string();
    }
}

async fn toggle_task_switcher(app: tauri::AppHandle, mode: &str) -> Result<bool, String> {
    let mode = normalize_switcher_mode(mode);
    if let Some(window) = app.get_webview_window(TASK_SWITCHER_LABEL) {
        let visible = window
            .is_visible()
            .map_err(|error| format!("SWITCHER_VISIBILITY_FAILED: {error}"))?;
        let current = get_switcher_mode(app.clone());
        if visible && current == mode {
            window
                .hide()
                .map_err(|error| format!("SWITCHER_HIDE_FAILED: {error}"))?;
            return Ok(false);
        }
        let _ = window.set_title(switcher_title(mode));
        window
            .show()
            .map_err(|error| format!("SWITCHER_SHOW_FAILED: {error}"))?;
        let _ = window.set_fullscreen(true);
        window
            .set_focus()
            .map_err(|error| format!("SWITCHER_FOCUS_FAILED: {error}"))?;
        publish_switcher_mode(&app, mode);
        return Ok(true);
    }

    publish_switcher_mode(&app, mode);
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        TASK_SWITCHER_LABEL,
        tauri::WebviewUrl::App("switcher.html".into()),
    )
    .title(switcher_title(mode))
    .fullscreen(true)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .visible(false)
    .build()
    .map_err(|error| format!("SWITCHER_CREATE_FAILED: {error}"))?;

    window
        .show()
        .map_err(|error| format!("SWITCHER_SHOW_FAILED: {error}"))?;
    window
        .set_focus()
        .map_err(|error| format!("SWITCHER_FOCUS_FAILED: {error}"))?;
    publish_switcher_mode(&app, mode);
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(SystemState::default())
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
                register_notification_identity(
                    &app_id,
                    &display_name,
                    toast_icon_path(app.handle()).as_deref(),
                );
                clean_legacy_uri_scheme();
            }

            if let Err(error) = setup_tray(app) {
                eprintln!("[tray] 创建托盘失败: {error}");
            }
            if let Err(error) = setup_shortcuts(app) {
                eprintln!("[shortcut] 初始化失败: {error}");
            }
            start_reminder_scheduler(app.handle().clone());

            let launched_hidden = std::env::args().any(|arg| arg == "--hidden");
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                // 运行期再设一次，避免旧配置或窗口状态插件带回原生标题栏。
                let _ = window.set_decorations(false);
                if launched_hidden {
                    let _ = window.hide();
                } else {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // 悬浮窗的位置由前端 localStorage 记忆，避免“上次是隐藏状态”时又被恢复成隐藏
                .with_denylist(&[QUEST_WIDGET_LABEL, TASK_SWITCHER_LABEL])
                // 可见性由应用自己控制：便签窗需要先隐藏创建、渲染完成后再 show。
                // 否则插件会在窗口创建时直接 show，露出未初始化的空白/列表页。
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED
                        | tauri_plugin_window_state::StateFlags::DECORATIONS
                        | tauri_plugin_window_state::StateFlags::FULLSCREEN,
                )
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .on_window_event(|window, event| {
            if window.label() != MAIN_WINDOW {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .manage(DbState::default())
        .manage(asr_stream::StreamState::default())
        .manage(download::DownloadHub::default())
        .manage(ai_api::AiApiState::default())
        .invoke_handler(tauri::generate_handler![
            ai_api::ai_api_start,
            ai_api::ai_api_stop,
            ai_api::ai_api_status,
            ai_api::ai_api_respond,
            ai_client::ai_chat,
            ai_client::ai_transcribe,
            asr_local::asr_model_status,
            asr_local::asr_model_download,
            asr_local::asr_model_cancel_download,
            asr_local::asr_model_delete,
            asr_local::ai_transcribe_local,
            asr_stream::asr_stream_status,
            asr_stream::asr_stream_download,
            asr_stream::asr_stream_cancel_download,
            asr_stream::asr_stream_delete,
            asr_stream::asr_stream_start,
            asr_stream::asr_stream_stop,
            recording::recording_export,
            secret::secret_encrypt,
            secret::secret_decrypt,
            db_exec,
            db_all,
            db_get,
            db_close,
            db_bytes,
            db_backup,
            webdav_request,
            file_read_text,
            file_write_text,
            file_read_base64,
            notify_desktop,
            set_ui_texts,
            set_reminder_sound,
            get_switcher_mode,
            set_switcher_mode,
            toggle_quest_widget,
            open_note_widget,
            system_info,
            set_shortcut,
            reset_shortcuts,
            set_shortcut_recording,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running ListDungeon");
}
