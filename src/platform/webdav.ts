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
function basicAuthHeader(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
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
