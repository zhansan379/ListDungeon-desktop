//! AI 数据接口：仅监听 127.0.0.1 的本地 HTTP 服务。
//!
//! Rust 只负责传输层（监听、鉴权、请求体读取、事件往返），
//! 具体读写全部转给主窗口的 `src/platform/aiApi` 处理，
//! 这样复用的就是界面同一套业务命令，不会出现两套规则。
//!
//! 鉴权：Authorization: Bearer <token>，或 x-ld-token: <token>。

use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tiny_http::{Header, Request, Response, Server, StatusCode};

const MAIN_WINDOW: &str = "main";
const REQUEST_EVENT: &str = "listdungeon-ai-api-request";
const API_PREFIX: &str = "/api/v1";
const MAX_BODY_BYTES: u64 = 2 * 1024 * 1024;
const BRIDGE_TIMEOUT: Duration = Duration::from_secs(30);

struct BridgeReply {
    status: u16,
    body: String,
}

struct RunningServer {
    stop: Arc<AtomicBool>,
    port: u16,
    join: Option<JoinHandle<()>>,
}

#[derive(Default)]
pub struct AiApiState {
    server: Mutex<Option<RunningServer>>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<BridgeReply>>>>,
    next_id: Arc<AtomicU64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiApiStatus {
    pub running: bool,
    pub port: Option<u16>,
}

impl AiApiState {
    fn current(&self) -> AiApiStatus {
        match self.server.lock() {
            Ok(guard) => match guard.as_ref() {
                Some(server) => AiApiStatus {
                    running: true,
                    port: Some(server.port),
                },
                None => AiApiStatus {
                    running: false,
                    port: None,
                },
            },
            Err(_) => AiApiStatus {
                running: false,
                port: None,
            },
        }
    }

    fn stop(&self) {
        let handle = match self.server.lock() {
            Ok(mut guard) => guard.take(),
            Err(_) => None,
        };
        if let Some(handle) = handle {
            handle.stop.store(true, Ordering::SeqCst);
            if let Some(join) = handle.join {
                let _ = join.join();
            }
        }
    }
}

fn respond(request: Request, status: u16, body: String) {
    let mut response = Response::from_string(body).with_status_code(StatusCode(status));
    for (name, value) in [
        ("Content-Type", "application/json; charset=utf-8"),
        ("Access-Control-Allow-Origin", "*"),
        (
            "Access-Control-Allow-Headers",
            "authorization, content-type, x-ld-token",
        ),
        (
            "Access-Control-Allow-Methods",
            "GET, POST, PATCH, DELETE, OPTIONS",
        ),
    ] {
        if let Ok(header) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
            response.add_header(header);
        }
    }
    let _ = request.respond(response);
}

fn error_body(code: &str, message: &str) -> String {
    serde_json::to_string(&json!({
        "ok": false,
        "error": { "code": code, "message": message },
    }))
    .unwrap_or_else(|_| "{\"ok\":false}".to_string())
}

fn header_value<'a>(request: &'a Request, name: &str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|header| header.field.as_str().as_str().eq_ignore_ascii_case(name))
        .map(|header| header.value.as_str())
}

fn authorized(request: &Request, token: &str) -> bool {
    if token.is_empty() {
        return false;
    }
    if let Some(value) = header_value(request, "Authorization") {
        if let Some(supplied) = value.strip_prefix("Bearer ") {
            return supplied.trim() == token;
        }
    }
    header_value(request, "x-ld-token").map(str::trim) == Some(token)
}

fn handle_request(
    mut request: Request,
    app: &AppHandle,
    token: &str,
    pending: &Arc<Mutex<HashMap<u64, mpsc::Sender<BridgeReply>>>>,
    next_id: &Arc<AtomicU64>,
) {
    let method = request.method().as_str().to_uppercase();
    let url = request.url().to_string();

    if method == "OPTIONS" {
        respond(request, 204, String::new());
        return;
    }
    if !url.starts_with(API_PREFIX) {
        respond(
            request,
            404,
            error_body("ROUTE_NOT_FOUND", "仅支持 /api/v1 下的接口"),
        );
        return;
    }
    if !authorized(&request, token) {
        respond(
            request,
            401,
            error_body("UNAUTHORIZED", "缺少或错误的 API token"),
        );
        return;
    }
    if !matches!(method.as_str(), "GET" | "POST" | "PATCH" | "DELETE") {
        respond(
            request,
            405,
            error_body("METHOD_NOT_ALLOWED", "不支持的请求方法"),
        );
        return;
    }

    if let Some(length) = request.body_length() {
        if length as u64 > MAX_BODY_BYTES {
            respond(
                request,
                413,
                error_body("BODY_TOO_LARGE", "请求体超过 2MB"),
            );
            return;
        }
    }

    let mut body = Vec::new();
    {
        let mut reader = request.as_reader().take(MAX_BODY_BYTES + 1);
        if let Err(error) = reader.read_to_end(&mut body) {
            respond(
                request,
                400,
                error_body("BODY_READ_FAILED", &error.to_string()),
            );
            return;
        }
    }
    if body.len() as u64 > MAX_BODY_BYTES {
        respond(
            request,
            413,
            error_body("BODY_TOO_LARGE", "请求体超过 2MB"),
        );
        return;
    }
    let body = String::from_utf8_lossy(&body).into_owned();

    let id = next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let (sender, receiver) = mpsc::channel::<BridgeReply>();
    if let Ok(mut guard) = pending.lock() {
        guard.insert(id, sender);
    } else {
        respond(
            request,
            500,
            error_body("AI_API_STATE_FAILED", "请求队列不可用"),
        );
        return;
    }

    let payload = json!({
        "id": id,
        "method": method,
        "path": url,
        "body": body,
    });

    if let Err(error) = app.emit_to(MAIN_WINDOW, REQUEST_EVENT, payload) {
        if let Ok(mut guard) = pending.lock() {
            guard.remove(&id);
        }
        respond(
            request,
            503,
            error_body(
                "APP_NOT_READY",
                &format!("主窗口未就绪，无法转发请求: {error}"),
            ),
        );
        return;
    }

    match receiver.recv_timeout(BRIDGE_TIMEOUT) {
        Ok(reply) => respond(request, reply.status, reply.body),
        Err(_) => {
            if let Ok(mut guard) = pending.lock() {
                guard.remove(&id);
            }
            respond(
                request,
                504,
                error_body("APP_TIMEOUT", "主窗口处理请求超时"),
            );
        }
    }
}

#[tauri::command]
pub fn ai_api_start(
    app: AppHandle,
    state: State<'_, AiApiState>,
    port: Option<u16>,
    token: String,
) -> Result<AiApiStatus, String> {
    let token = token.trim().to_string();
    if token.len() < 8 {
        return Err("AI_API_TOKEN_INVALID: token 至少 8 个字符".to_string());
    }

    state.stop();

    let server = Server::http(("127.0.0.1", port.unwrap_or(0)))
        .map_err(|error| format!("AI_API_BIND_FAILED: {error}"))?;
    let actual_port = server
        .server_addr()
        .to_ip()
        .map(|addr| addr.port())
        .ok_or_else(|| "AI_API_BIND_FAILED: 无法解析监听端口".to_string())?;

    let stop = Arc::new(AtomicBool::new(false));
    let stop_thread = stop.clone();
    let pending = state.pending.clone();
    let next_id = state.next_id.clone();

    let join = thread::spawn(move || {
        loop {
            if stop_thread.load(Ordering::SeqCst) {
                break;
            }
            match server.recv_timeout(Duration::from_millis(150)) {
                Ok(Some(request)) => {
                    handle_request(request, &app, &token, &pending, &next_id)
                }
                Ok(None) => {}
                Err(error) => {
                    eprintln!("[ai-api] 监听失败: {error}");
                    break;
                }
            }
        }
    });

    if let Ok(mut guard) = state.server.lock() {
        *guard = Some(RunningServer {
            stop,
            port: actual_port,
            join: Some(join),
        });
    }

    Ok(AiApiStatus {
        running: true,
        port: Some(actual_port),
    })
}

#[tauri::command]
pub fn ai_api_stop(state: State<'_, AiApiState>) -> AiApiStatus {
    state.stop();
    AiApiStatus {
        running: false,
        port: None,
    }
}

#[tauri::command]
pub fn ai_api_status(state: State<'_, AiApiState>) -> AiApiStatus {
    state.current()
}

/// 主窗口处理完请求后回填结果；超时后 id 已被清理，返回错误即可。
#[tauri::command]
pub fn ai_api_respond(
    state: State<'_, AiApiState>,
    id: u64,
    status: Option<u16>,
    body: String,
) -> Result<(), String> {
    let sender = {
        let mut guard = state
            .pending
            .lock()
            .map_err(|_| "AI_API_STATE_LOCK_FAILED".to_string())?;
        guard.remove(&id)
    };
    let Some(sender) = sender else {
        return Err("AI_API_REQUEST_EXPIRED".to_string());
    };
    sender
        .send(BridgeReply {
            status: status.unwrap_or(200).clamp(100, 599),
            body,
        })
        .map_err(|_| "AI_API_RESPONSE_DROPPED".to_string())
}
