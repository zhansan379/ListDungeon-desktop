import { APP_VERSION } from './appContext';
import { isTauri } from './notification';
import { storage } from './storage';
import { t } from '@/i18n';

const ENDPOINT_KEY = 'listdungeon.updateEndpoint';

/**
 * 默认更新源：GitHub 最新 Release 里的 latest.json。
 * 用户没配置过时直接用它，开箱即可在线更新；配置后以本地值为准。
 */
export const DEFAULT_UPDATE_ENDPOINT =
  'https://github.com/zhansan379/ListDungeon-desktop/releases/latest/download/latest.json';

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes?: string | null;
  date?: string | null;
}

export function getUpdateEndpoint(): string {
  const stored = (storage.get(ENDPOINT_KEY) ?? '').trim();
  if (!stored) return DEFAULT_UPDATE_ENDPOINT;
  // 旧版更新源输入框 maxlength=80，会把内置默认地址截成 .../lates，
  // 保存后必然 404。识别出「默认地址的前缀」就丢弃，回到内置默认源。
  if (
    stored.length >= 60 &&
    stored.length < DEFAULT_UPDATE_ENDPOINT.length &&
    DEFAULT_UPDATE_ENDPOINT.startsWith(stored) &&
    stored.includes('/releases/')
  ) {
    storage.remove(ENDPOINT_KEY);
    return DEFAULT_UPDATE_ENDPOINT;
  }
  return stored;
}

export function setUpdateEndpoint(value: string): void {
  const endpoint = value.trim();
  if (endpoint) storage.set(ENDPOINT_KEY, endpoint);
  else storage.remove(ENDPOINT_KEY);
}

export function updateEndpointLabel(): string {
  const endpoint = getUpdateEndpoint();
  if (!endpoint) return t('settings.updateNotConfigured');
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
  if (raw.includes('UPDATE_ENDPOINT_MISSING'))
    return t('platform.updateEndpointMissing');
  if (raw.includes('UPDATE_DESKTOP_ONLY'))
    return t('platform.updateDesktopOnly');
  if (raw.includes('UPDATE_ENDPOINT_INVALID'))
    return t('platform.updateEndpointInvalid');
  if (raw.includes('UPDATE_CHECK_FAILED'))
    return t('platform.updateCheckFailed');
  if (raw.includes('UPDATE_INSTALL_FAILED'))
    return t('platform.updateInstallFailed');
  if (raw.includes('UPDATE_ENDPOINT_REJECTED'))
    return t('platform.updateEndpointRejected');
  return raw || t('platform.updateFailed');
}

export { APP_VERSION };
