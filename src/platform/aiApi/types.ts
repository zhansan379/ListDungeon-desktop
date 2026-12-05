/** Rust → 主窗口的接口请求信封。 */
export interface AiApiRequest {
  id: number;
  method: string;
  path: string;
  body: string;
}

export interface AiApiErrorPayload {
  code: string;
  message: string;
}

/** 路由处理结果：状态码 + 已序列化的 JSON 文本。 */
export interface AiApiReply {
  status: number;
  body: string;
}

export interface AiApiConfig {
  enabled: boolean;
  port: number;
  token: string;
}

export interface AiApiRuntimeStatus {
  running: boolean;
  port: number | null;
  url: string | null;
  error: string;
}
