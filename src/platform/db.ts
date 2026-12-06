import { AppDatabase } from '@/data/sqlite/appDatabase';
import { MOCK_DATABASE_NAME, maybeSeedMockData } from '@/mock';
import { t } from '@/i18n';
import { APP_VERSION } from './appContext';
import { getDeviceId } from './device';
import { isTauriRuntime } from './env';

let opening: Promise<AppDatabase> | null = null;
let fatalError: Error | null = null;

function isFatalDatabaseError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  return raw.includes('DB_SCHEMA_TOO_') || raw.includes('DB_BACKUP_FAILED');
}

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
    backup: isTauriRuntime()
      ? async ({ from, to }) => {
          const { tauriDatabaseBackup } = await import('./db-tauri');
          const path = await tauriDatabaseBackup(MOCK_DATABASE_NAME, from, to);
          // eslint-disable-next-line no-console
          console.info(`[ListDungeon] 迁移前已备份数据库：${path}`);
          return path;
        }
      : undefined,
  });
  await maybeSeedMockData(db);
  return db;
}

/**
 * 单例数据库。
 * 普通错误清空缓存，允许页面重试；版本冲突 / 备份失败是致命错误，
 * 缓存后由启动弹窗统一说明，避免每个页面各失败一次。
 */
export function getDatabase(): Promise<AppDatabase> {
  if (fatalError) return Promise.reject(fatalError);
  if (!opening) {
    opening = openDatabase().catch((error) => {
      console.error('[ListDungeon] 本地数据库打开失败', error);
      // 版本/备份类错误重试也不会好，缓存下来避免每个页面各弹一次；
      // 其他错误（例如临时 IO 失败）仍允许页面重试。
      if (isFatalDatabaseError(error)) {
        fatalError = error instanceof Error ? error : new Error(String(error));
      } else {
        opening = null;
      }
      throw error;
    });
  }
  return opening;
}

export interface DatabaseFatalMessage {
  title: string;
  body: string;
}

/** 把版本冲突 / 备份失败翻译成给用户的说明；普通错误返回 null。 */
export function databaseFatalMessage(
  error: unknown,
): DatabaseFatalMessage | null {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const version =
    /DB_SCHEMA_TOO_(NEW|OLD):\s*current=(\d+)\s*expected=(\d+)/.exec(raw);
  if (version) {
    const tooNew = version[1] === 'NEW';
    return {
      title: t(
        tooNew
          ? 'platform.dbSchemaTooNewTitle'
          : 'platform.dbSchemaTooOldTitle',
      ),
      body: t(
        tooNew ? 'platform.dbSchemaTooNewBody' : 'platform.dbSchemaTooOldBody',
        { current: version[2], expected: version[3] },
      ),
    };
  }
  if (raw.includes('DB_BACKUP_FAILED')) {
    return {
      title: t('platform.dbBackupFailedTitle'),
      body: t('platform.dbBackupFailedBody', {
        error: raw.replace(/^DB_OPEN_FAILED:\s*/, ''),
      }),
    };
  }
  return null;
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
