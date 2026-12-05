import {
  DEFAULT_WEBDAV_FOLDER,
  DEFAULT_WEBDAV_SERVER,
  normalizeWebDavConfig,
  readWebDavSyncState,
  type WebDavConfig,
  type WebDavSyncState,
} from '@/data/transfer/webdavSync';
import {
  syncIncremental,
  testIncrementalWebDav,
  type IncrementalSyncResult,
} from '@/data/transfer/incrementalSync';
import { makeCommandContext } from './appContext';
import { getDatabase } from './db';
import { storage } from './storage';
import { webdavRequest } from './webdav';

/**
 * 同步配置存放在 localStorage。
 * 注意：应用密码是明文保存的，仅适合个人设备；后续要更强保护可以接
 * Windows 凭据管理器 / Android Keystore。
 */
export const WEBDAV_SETTINGS_KEY = 'listdungeon.webdav';

const defaultConfig = normalizeWebDavConfig({
  server: DEFAULT_WEBDAV_SERVER,
  folder: DEFAULT_WEBDAV_FOLDER,
});

export function readWebDavConfig(): WebDavConfig {
  const stored = storage.getJson<Partial<WebDavConfig> | null>(
    WEBDAV_SETTINGS_KEY,
    null,
  );
  if (!stored) return { ...defaultConfig };
  return normalizeWebDavConfig({ ...defaultConfig, ...stored });
}

export function saveWebDavConfig(config: Partial<WebDavConfig>): WebDavConfig {
  const normalized = normalizeWebDavConfig(config);
  storage.setJson(WEBDAV_SETTINGS_KEY, normalized);
  return normalized;
}

export function clearWebDavConfig(): void {
  storage.remove(WEBDAV_SETTINGS_KEY);
}

export async function testWebDavConnection(
  config: WebDavConfig,
): Promise<{ folderReady: boolean; fileExists: boolean }> {
  return testIncrementalWebDav({
    config,
    request: (init) => webdavRequest(init, config),
  });
}

export async function runWebDavSync(): Promise<IncrementalSyncResult> {
  const config = readWebDavConfig();
  const db = await getDatabase();
  return syncIncremental({
    db,
    ctx: makeCommandContext(),
    config,
    request: (init) => webdavRequest(init, config),
  });
}

export async function loadWebDavSyncState(): Promise<WebDavSyncState> {
  const db = await getDatabase();
  return readWebDavSyncState(db);
}
