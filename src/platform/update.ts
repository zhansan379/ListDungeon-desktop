import { APP_VERSION } from './appContext';
import { isTauri } from './notification';
import { storage } from './storage';

const ENDPOINT_KEY = 'listdungeon.updateEndpoint';

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes?: string | null;
  date?: string | null;
}

export function getUpdateEndpoint(): string {
  return (storage.get(ENDPOINT_KEY) ?? '').trim();
}

export function setUpdateEndpoint(value: string): void {
  const endpoint = value.trim();
  if (endpoint) storage.set(ENDPOINT_KEY, endpoint);
  else storage.remove(ENDPOINT_KEY);
}

export function updateEndpointLabel(): string {
  const endpoint = getUpdateEndpoint();
  if (!endpoint) return '未配置';
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

export function updateSupported(): boolean {
  return isTauri();
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!isTauri()) throw new Error('UPDATE_DESKTOP_ONLY');
  const endpoint = getUpdateEndpoint();
  if (!endpoint) throw new Error('UPDATE_ENDPOINT_MISSING');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<UpdateInfo | null>('check_update', { endpoint });
}

export async function installUpdate(): Promise<void> {
  if (!isTauri()) throw new Error('UPDATE_DESKTOP_ONLY');
  const endpoint = getUpdateEndpoint();
  if (!endpoint) throw new Error('UPDATE_ENDPOINT_MISSING');
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('install_update', { endpoint });
}

export function updateErrorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (raw.includes('UPDATE_ENDPOINT_MISSING')) return '还没有配置更新源';
  if (raw.includes('UPDATE_DESKTOP_ONLY')) return '仅桌面端支持自动更新';
  if (raw.includes('UPDATE_ENDPOINT_INVALID')) return '更新源地址无效';
  if (raw.includes('UPDATE_CHECK_FAILED'))
    return '检查更新失败，请确认更新源可访问';
  if (raw.includes('UPDATE_INSTALL_FAILED')) return '安装更新失败，请稍后重试';
  if (raw.includes('UPDATE_ENDPOINT_REJECTED')) return '更新源必须使用 HTTPS';
  return raw || '检查更新失败';
}

export { APP_VERSION };
