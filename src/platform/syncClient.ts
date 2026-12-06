import {
  DEFAULT_WEBDAV_FOLDER,
  DEFAULT_WEBDAV_SERVER,
  normalizeWebDavConfig,
  readWebDavSyncState,
  type WebDavConfig,
  type WebDavSyncState,
} from '@/data/transfer/webdavSync';
import {
  rebuildSnapshot,
  syncIncremental,
  testIncrementalWebDav,
  type IncrementalSyncResult,
  type SnapshotRebuildResult,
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
  notifyConfigChanged();
  return normalized;
}

export function clearWebDavConfig(): void {
  storage.remove(WEBDAV_SETTINGS_KEY);
  notifyConfigChanged();
}

function notifyConfigChanged(): void {
  try {
    globalThis.window?.dispatchEvent(
      new Event('listdungeon-sync-config-changed'),
    );
  } catch {
    // 非窗口环境忽略
  }
}

export async function testWebDavConnection(
  config: WebDavConfig,
): Promise<{ folderReady: boolean; fileExists: boolean }> {
  return testIncrementalWebDav({
    config,
    request: (init) => webdavRequest(init, config),
  });
}

let syncPromise: Promise<IncrementalSyncResult> | null = null;

async function performWebDavSync(): Promise<IncrementalSyncResult> {
  const config = readWebDavConfig();
  const db = await getDatabase();
  return syncIncremental({
    db,
    ctx: makeCommandContext(),
    config,
    request: (init) => webdavRequest(init, config),
  });
}

/** 标题栏和设置页可能同时触发；共享同一个进行中的 Promise。 */
export function runWebDavSync(): Promise<IncrementalSyncResult> {
  if (syncPromise) return syncPromise;
  syncPromise = performWebDavSync().finally(() => {
    syncPromise = null;
  });
  return syncPromise;
}

let snapshotPromise: Promise<SnapshotRebuildResult> | null = null;

async function performSnapshotRebuild(): Promise<SnapshotRebuildResult> {
  // 与普通同步串行，避免两边同时改 manifest 撞 412
  if (syncPromise) await syncPromise.catch(() => undefined);
  const config = readWebDavConfig();
  const db = await getDatabase();
  return rebuildSnapshot({
    db,
    ctx: makeCommandContext(),
    config,
    request: (init) => webdavRequest(init, config),
  });
}

/** 补传历史数据：把本机全部数据打包成一份新快照推到远端。 */
export function rebuildWebDavSnapshot(): Promise<SnapshotRebuildResult> {
  if (snapshotPromise) return snapshotPromise;
  snapshotPromise = performSnapshotRebuild().finally(() => {
    snapshotPromise = null;
  });
  return snapshotPromise;
}

export async function loadWebDavSyncState(): Promise<WebDavSyncState> {
  const db = await getDatabase();
  return readWebDavSyncState(db);
}
