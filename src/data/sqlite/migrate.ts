import type { RawSql } from '../driver';
import { SCHEMA } from './schema';

/**
 * 结构变更时 +1，并在 MIGRATIONS 里补一条 `to = 新版本` 的迁移。
 *
 * 公开发行后不再允许「版本对不上就重建」：遇到未知版本、过旧版本或
 * 由更新版本创建的库，一律拒绝打开并保留原文件，由界面提示恢复备份。
 */
export const SCHEMA_VERSION = 29;

/** 23 之前是未公开的预发布库，没有迁移路径。 */
const MIN_MIGRATABLE_VERSION = 23;

export type DatabaseMigrationErrorCode =
  'DB_SCHEMA_TOO_NEW' | 'DB_SCHEMA_TOO_OLD';

export class DatabaseMigrationError extends Error {
  constructor(
    readonly code: DatabaseMigrationErrorCode,
    readonly current: number,
    readonly expected: number,
  ) {
    super(`${code}: current=${current} expected=${expected}`);
    this.name = 'DatabaseMigrationError';
  }
}

export interface MigrationBackupInfo {
  from: number;
  to: number;
}

export interface MigrationOptions {
  /**
   * 真正要改结构前调用；返回备份文件路径（可为 null）。
   * 抛错会中止迁移，数据库保持原样。
   */
  backup?: (info: MigrationBackupInfo) => Promise<string | null>;
}

interface MigrationStep {
  /** 执行完后数据库处于这个版本。 */
  to: number;
  run: (raw: RawSql) => Promise<void>;
}

async function readVersion(raw: RawSql): Promise<number> {
  try {
    const row = await raw.get<{ user_version: number }>('PRAGMA user_version');
    if (row) return Number(row.user_version ?? 0);
  } catch {
    // plus.sqlite 或旧 WebView 可能不支持该 PRAGMA，回退到 meta
  }

  try {
    const row = await raw.get<{ value: string }>(
      `SELECT value FROM meta WHERE key = 'schema_version'`,
    );
    if (row) return Number(row.value);
  } catch {
    // 首次启动时 meta 还不存在
  }

  return 0;
}

async function writeVersion(raw: RawSql, version: number): Promise<void> {
  try {
    await raw.exec(`PRAGMA user_version = ${version}`);
  } catch (error) {
    console.warn('[ListDungeon] 无法写入 user_version，继续使用 meta', error);
  }

  try {
    await raw.exec(
      `INSERT INTO meta(key, value) VALUES ('schema_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [String(version)],
    );
  } catch {
    // meta 表在首次建库前不存在
  }
}

async function hasUserTables(raw: RawSql): Promise<boolean> {
  const row = await raw.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
  );
  return Number(row?.n ?? 0) > 0;
}

async function tableExists(raw: RawSql, table: string): Promise<boolean> {
  const row = await raw.get<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
    [table],
  );
  return Boolean(row);
}

async function addColumnIfMissing(
  raw: RawSql,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  const columns = await raw.all<{ name: string }>(
    `PRAGMA table_info("${table}")`,
  );
  if (columns.some((item) => item.name === column)) return;
  await raw.exec(`ALTER TABLE "${table}" ADD COLUMN ${column} ${definition}`);
}

/**
 * 逐版本迁移表。新增结构时：
 * 1. 改 schema.ts 并 +1 SCHEMA_VERSION；
 * 2. 在这里追加 `{ to: 新版本, run }`，用 addColumnIfMissing 补旧表的新列；
 *    新增的表 / 索引交给 SCHEMA（CREATE ... IF NOT EXISTS）即可。
 */
const MIGRATIONS: MigrationStep[] = [
  {
    // v23–v26 是预发布库：便签属于纯增量功能，先补列再执行完整 SCHEMA。
    to: 27,
    run: async (raw) => {
      if (await tableExists(raw, 'note')) {
        await addColumnIfMissing(
          raw,
          'note',
          'sort_order',
          'INTEGER NOT NULL DEFAULT 0',
        );
        await addColumnIfMissing(raw, 'note', 'pos_x', 'INTEGER');
        await addColumnIfMissing(raw, 'note', 'pos_y', 'INTEGER');
        await addColumnIfMissing(
          raw,
          'note',
          'z_index',
          'INTEGER NOT NULL DEFAULT 0',
        );
        await addColumnIfMissing(
          raw,
          'note',
          'sync_at',
          'INTEGER NOT NULL DEFAULT 0',
        );
      }
      if (await tableExists(raw, 'note_group')) {
        await addColumnIfMissing(raw, 'note_group', 'deleted_at', 'INTEGER');
      }
      await raw.exec(SCHEMA);
      // 旧便签没有同步时间戳：用最后编辑时间补一版，避免第一次同步被判成最旧。
      await raw.exec('UPDATE note SET sync_at = updated_at WHERE sync_at = 0');
    },
  },
  {
    // 自由画布便签支持手动拖宽：旧便签保持 NULL，继续按内容自动撑开。
    to: 28,
    run: async (raw) => {
      if (await tableExists(raw, 'note')) {
        await addColumnIfMissing(raw, 'note', 'width', 'INTEGER');
      }
    },
  },
  {
    // 口述练习历史是新表，不涉及旧列；建表交给下面的 SCHEMA。
    to: 29,
    run: async () => {},
  },
];

async function inTransaction(
  raw: RawSql,
  task: () => Promise<void>,
): Promise<void> {
  await raw.exec('BEGIN IMMEDIATE');
  try {
    await task();
    await raw.exec('COMMIT');
  } catch (error) {
    try {
      await raw.exec('ROLLBACK');
    } catch {
      // 回滚失败时保留原始错误
    }
    throw error;
  }
}

export async function migrate(
  raw: RawSql,
  options: MigrationOptions = {},
): Promise<void> {
  const current = await readVersion(raw);
  if (current === SCHEMA_VERSION) return;

  if (current > SCHEMA_VERSION) {
    throw new DatabaseMigrationError(
      'DB_SCHEMA_TOO_NEW',
      current,
      SCHEMA_VERSION,
    );
  }

  // 全新库：没有版本号，也没有任何业务表。
  if (current === 0) {
    if (await hasUserTables(raw)) {
      throw new DatabaseMigrationError(
        'DB_SCHEMA_TOO_OLD',
        current,
        SCHEMA_VERSION,
      );
    }
    await inTransaction(raw, async () => {
      await raw.exec(SCHEMA);
      await writeVersion(raw, SCHEMA_VERSION);
    });
    return;
  }

  if (current < MIN_MIGRATABLE_VERSION) {
    throw new DatabaseMigrationError(
      'DB_SCHEMA_TOO_OLD',
      current,
      SCHEMA_VERSION,
    );
  }

  if (options.backup) {
    await options.backup({ from: current, to: SCHEMA_VERSION });
  }

  await inTransaction(raw, async () => {
    for (const step of MIGRATIONS) {
      if (step.to <= current) continue;
      await step.run(raw);
    }
    // 新版本新增的表 / 索引由 SCHEMA 补齐；新列必须写在对应步骤里。
    await raw.exec(SCHEMA);
    await writeVersion(raw, SCHEMA_VERSION);
  });
}

export async function seed(
  raw: RawSql,
  options: { deviceId: string; appVersion: string },
): Promise<void> {
  await raw.exec(
    `INSERT OR IGNORE INTO meta(key, value) VALUES
    ('device_id', ?),
    ('app_version', ?),
    ('new_card_daily_limit', '10'),
    ('review_daily_limit', '100'),
    ('review_limit_auto', '1'),
    ('target_retention', '0.90')`,
    [options.deviceId, options.appVersion],
  );
  await raw.exec(
    `INSERT INTO meta(key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [String(SCHEMA_VERSION)],
  );
  await raw.exec('INSERT OR IGNORE INTO sync_state(id, cursor) VALUES (1, 0)');
}
