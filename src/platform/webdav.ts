import type {
  WebDavRequestInit,
  WebDavResponse,
} from '@/data/transfer/webdavSync';
import { isTauriRuntime } from './env';

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

let invokePromise: Promise<InvokeFn> | null = null;

async function invoke<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!invokePromise) {
    invokePromise = import('@tauri-apps/api/core').then(
      (module) => module.invoke as InvokeFn,
    );
  }
  const call = await invokePromise;
  return call<T>(cmd, args);
}

export interface WebDavAuth {
  username: string;
  password: string;
}

/**
 * 浏览器预览没有原生 HTTP，fetch 会被 WebDAV 服务的 CORS 拦下来。
 * 桌面端与移动端都走各自的原生实现，这里只保留一个尽量正确的兜底。
 */
const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * 浏览器/桌面 WebView 有 btoa，但 uni-app App 端不保证。
 * 坚果云账号和应用密码都是 ASCII，这里直接用纯 JS Base64。
 */
function basicAuthHeader(username: string, password: string): string {
  const raw = `${username}:${password}`;
  let result = '';
  for (let index = 0; index < raw.length; index += 3) {
    const first = raw.charCodeAt(index);
    const second = index + 1 < raw.length ? raw.charCodeAt(index + 1) : 0;
    const third = index + 2 < raw.length ? raw.charCodeAt(index + 2) : 0;
    result += BASE64_ALPHABET[first >> 2] ?? '';
    result += BASE64_ALPHABET[((first & 3) << 4) | (second >> 4)] ?? '';
    result +=
      index + 1 < raw.length
        ? (BASE64_ALPHABET[((second & 15) << 2) | (third >> 6)] ?? '')
        : '=';
    result +=
      index + 2 < raw.length ? (BASE64_ALPHABET[third & 63] ?? '') : '=';
  }
  return `Basic ${result}`;
}

export async function webdavRequest(
  init: WebDavRequestInit,
  auth: WebDavAuth,
): Promise<WebDavResponse> {
  if (isTauriRuntime()) {
    return invoke<WebDavResponse>('webdav_request', {
      method: init.method,
      url: init.url,
      headers: Object.entries(init.headers ?? {}),
      body: init.body ?? null,
      username: auth.username || null,
      password: auth.password || null,
    });
  }

  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (auth.username) {
    headers.Authorization = basicAuthHeader(auth.username, auth.password);
  }
  const response = await fetch(init.url, {
    method: init.method,
    headers,
    body: init.body,
  });
  return {
    status: response.status,
    body: await response.text(),
    etag: response.headers.get('etag') ?? undefined,
  };
}
