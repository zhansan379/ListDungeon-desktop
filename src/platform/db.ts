import { AppDatabase } from '@/data/sqlite/appDatabase';
import { MOCK_DATABASE_NAME, maybeSeedMockData } from '@/mock';
import { APP_VERSION } from './appContext';
import { getDeviceId } from './device';
import { isTauriRuntime } from './env';

let opening: Promise<AppDatabase> | null = null;

async function createDriver(name: string) {
  if (isTauriRuntime()) {
    const { createTauriDriver } = await import('./db-tauri');
    return createTauriDriver(name);
  }
  const { createBrowserDriver } = await import('./db-browser');
  return createBrowserDriver(name);
}

async function openDatabase(): Promise<AppDatabase> {
  const driver = await createDriver(MOCK_DATABASE_NAME);
  const db = await AppDatabase.open(driver, {
    deviceId: getDeviceId(),
    appVersion: APP_VERSION,
  });
  await maybeSeedMockData(db);
  return db;
}

/**
 * 单例数据库。初始化失败时清空缓存，允许页面重试。
 */
export function getDatabase(): Promise<AppDatabase> {
  if (!opening) {
    opening = openDatabase().catch((error) => {
      console.error('[ListDungeon] 本地数据库打开失败', error);
      opening = null;
      throw error;
    });
  }
  return opening;
}

/** 数据库实际占用字节数，读不到时返回 0。 */
export async function getDatabaseBytes(): Promise<number> {
  try {
    if (isTauriRuntime()) {
      const { tauriDatabaseBytes } = await import('./db-tauri');
      return tauriDatabaseBytes(MOCK_DATABASE_NAME);
    }
    const { getBrowserDatabaseBytes } = await import('./db-browser');
    return getBrowserDatabaseBytes(MOCK_DATABASE_NAME);
  } catch {
    return 0;
  }
}
