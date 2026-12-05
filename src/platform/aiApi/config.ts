import { getDatabase } from '@/platform/db';
import { isTauriRuntime } from '@/platform/env';
import type { AiApiConfig, AiApiRuntimeStatus } from './types';

export const DEFAULT_AI_API_PORT = 46321;

const KEY_ENABLED = 'ai_api_enabled';
const KEY_PORT = 'ai_api_port';
const KEY_TOKEN = 'ai_api_token';
const KEY_ERROR = 'ai_api_last_error';

let lastError = '';

function randomToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

async function readMeta(keys: string[]): Promise<Map<string, string>> {
  const db = await getDatabase();
  return db.read(async (tx) => {
    const placeholders = keys.map(() => '?').join(',');
    const rows = await tx.all<{ key: string; value: string }>(
      `SELECT key, value FROM meta WHERE key IN (${placeholders})`,
      keys,
    );
    return new Map(rows.map((row) => [row.key, row.value]));
  });
}

async function writeMeta(patch: Record<string, string>): Promise<void> {
  const entries = Object.entries(patch);
  if (entries.length === 0) return;
  const db = await getDatabase();
  await db.write(async (tx) => {
    for (const [key, value] of entries) {
      await tx.exec(
        `INSERT INTO meta(key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [key, value],
      );
    }
  });
}

function normalizePort(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
    return DEFAULT_AI_API_PORT;
  }
  return parsed;
}

export async function readAiApiConfig(): Promise<AiApiConfig> {
  const values = await readMeta([KEY_ENABLED, KEY_PORT, KEY_TOKEN, KEY_ERROR]);
  lastError = values.get(KEY_ERROR) ?? '';
  const enabled = values.get(KEY_ENABLED) === '1';
  const port = normalizePort(values.get(KEY_PORT) ?? DEFAULT_AI_API_PORT);
  const token = values.get(KEY_TOKEN) ?? '';
  if (!token) {
    const generated = randomToken();
    await writeMeta({ [KEY_TOKEN]: generated });
    return { enabled, port, token: generated };
  }
  return { enabled, port, token };
}

export async function saveAiApiConfig(
  patch: Partial<AiApiConfig>,
): Promise<AiApiConfig> {
  const next: Record<string, string> = {};
  if (patch.enabled !== undefined)
    next[KEY_ENABLED] = patch.enabled ? '1' : '0';
  if (patch.port !== undefined)
    next[KEY_PORT] = String(normalizePort(patch.port));
  if (patch.token !== undefined) next[KEY_TOKEN] = patch.token;
  await writeMeta(next);
  return readAiApiConfig();
}

export async function regenerateAiApiToken(): Promise<string> {
  const token = randomToken();
  await writeMeta({ [KEY_TOKEN]: token });
  return token;
}

async function invokeStatus(): Promise<AiApiRuntimeStatus> {
  if (!isTauriRuntime()) {
    return {
      running: false,
      port: null,
      url: null,
      error: '',
    };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const status = await invoke<{ running: boolean; port: number | null }>(
    'ai_api_status',
  );
  return {
    running: status.running,
    port: status.port,
    url: status.port ? `http://127.0.0.1:${status.port}` : null,
    error: lastError,
  };
}

/**
 * 让服务状态跟随配置：
 * 关闭时停掉监听；开启时按当前端口和 token 重启，保证改端口后立即生效。
 */
export async function syncAiApiServer(): Promise<AiApiRuntimeStatus> {
  if (!isTauriRuntime()) {
    return {
      running: false,
      port: null,
      url: null,
      error: '',
    };
  }
  const config = await readAiApiConfig();
  const { invoke } = await import('@tauri-apps/api/core');

  if (!config.enabled) {
    lastError = '';
    await invoke('ai_api_stop').catch(() => undefined);
    return { running: false, port: null, url: null, error: '' };
  }

  try {
    const status = await invoke<{ running: boolean; port: number | null }>(
      'ai_api_start',
      { port: config.port, token: config.token },
    );
    lastError = '';
    await writeMeta({ [KEY_ERROR]: '' });
    return {
      running: status.running,
      port: status.port,
      url: status.port ? `http://127.0.0.1:${status.port}` : null,
      error: '',
    };
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    await writeMeta({ [KEY_ERROR]: lastError });
    return { running: false, port: null, url: null, error: lastError };
  }
}

export async function getAiApiStatus(): Promise<AiApiRuntimeStatus> {
  return invokeStatus();
}

/** 启动时：安装请求桥并恢复上次开启的接口。 */
export async function initAiApi(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { initAiApiBridge } = await import('./bridge');
  await initAiApiBridge();
  await syncAiApiServer();
}
