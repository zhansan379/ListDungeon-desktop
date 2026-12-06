import type { RawSql, SqlDriver } from '../driver';
import { migrate, seed, type MigrationBackupInfo } from './migrate';

class Mutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task, task);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

export interface OpenOptions {
  deviceId: string;
  appVersion: string;
  /** 迁移前备份，桌面端由 Rust 侧 VACUUM INTO 实现。 */
  backup?: (info: MigrationBackupInfo) => Promise<string | null>;
}

async function bestEffort(driver: SqlDriver, sql: string): Promise<void> {
  try {
    await driver.exec(sql);
  } catch (error) {
    console.warn(`[ListDungeon] 跳过 ${sql}`, error);
  }
}

/**
 * 本地数据库门面：
 * - 所有读写串行化，避免 plus.sqlite 单连接并发问题
 * - 写操作使用 BEGIN IMMEDIATE，保证任务状态与经验事件同事务
 */
export class AppDatabase {
  private readonly mutex = new Mutex();

  private constructor(private readonly driver: SqlDriver) {}

  static async open(
    driver: SqlDriver,
    options: OpenOptions,
  ): Promise<AppDatabase> {
    try {
      // PRAGMA 在部分 plus.sqlite / 旧 WebView 上可能不可用，不能阻塞建库
      // 不启用 WAL：PRAGMA journal_mode 会返回一行结果，plus.sqlite 的 executeSql
      // 走 Android SQLiteDatabase.execSQL 时会报 -1404；且单连接 + 串行写入也吃不到收益。
      await bestEffort(driver, 'PRAGMA foreign_keys = ON');
      await bestEffort(driver, 'PRAGMA synchronous = NORMAL');

      await migrate(driver, { backup: options.backup });
      await seed(driver, options);
      await driver.flush?.();
      return new AppDatabase(driver);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`DB_OPEN_FAILED: ${message}`, { cause: error });
    }
  }

  read<T>(task: (tx: RawSql) => Promise<T>): Promise<T> {
    return this.mutex.run(() => task(this.driver));
  }

  write<T>(task: (tx: RawSql) => Promise<T>): Promise<T> {
    return this.mutex.run(async () => {
      await this.driver.exec('BEGIN IMMEDIATE');
      try {
        const result = await task(this.driver);
        await this.driver.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          await this.driver.exec('ROLLBACK');
        } catch {
          // 回滚失败时保留原始错误
        }
        throw error;
      }
    });
  }

  close(): Promise<void> {
    return this.driver.close();
  }
}
