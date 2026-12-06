import type { SqlDriver } from '@/data/driver';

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

/** undefined 统一成 null，与 core 里的 toSqlValues 约定一致。 */
function paramsOf(params: readonly unknown[] | undefined): unknown[] {
  return (params ?? []).map((param) => {
    if (param === undefined) return null;
    if (typeof param === 'boolean') return param ? 1 : 0;
    return param;
  });
}

/**
 * 原生 SQLite 驱动。
 * Rust 侧用 Mutex<Connection> 保证单连接：BEGIN / COMMIT 落在同一个连接上，
 * 这与 AppDatabase.write 的事务语义严格一致。
 */
export function createTauriDriver(name: string): SqlDriver {
  return {
    async exec(sql: string, params: readonly unknown[] = []): Promise<void> {
      await invoke('db_exec', { name, sql, params: paramsOf(params) });
    },
    all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      return invoke<T[]>('db_all', { name, sql, params: paramsOf(params) });
    },
    async get<T>(
      sql: string,
      params: readonly unknown[] = [],
    ): Promise<T | undefined> {
      const rows = await invoke<T[]>('db_get', {
        name,
        sql,
        params: paramsOf(params),
      });
      return rows[0];
    },
    async close(): Promise<void> {
      await invoke('db_close', { name });
    },
    async flush(): Promise<void> {
      // 原生文件持久化不需要 flush
    },
  };
}

/** 数据库文件占用字节数。 */
export function tauriDatabaseBytes(name: string): Promise<number> {
  return invoke<number>('db_bytes', { name });
}

/**
 * 迁移前备份：Rust 侧用 VACUUM INTO 生成一致性快照（含 WAL 里未落盘的部分），
 * 返回备份文件的绝对路径；备份失败会抛错，迁移随之中止。
 */
export function tauriDatabaseBackup(
  name: string,
  fromVersion: number,
  toVersion: number,
): Promise<string> {
  return invoke<string>('db_backup', { name, fromVersion, toVersion });
}
