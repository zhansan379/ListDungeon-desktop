import { APP_VERSION } from './appContext';
import { isTauri } from './notification';
import { storage } from './storage';
import { t } from '@/i18n';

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
