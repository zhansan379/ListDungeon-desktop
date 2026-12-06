import type { RawSql } from '../driver';
import { SCHEMA } from './schema';

/**
 * 预发布阶段：不做历史版本兼容。
 * 结构变更时直接改 schema.ts 并 +1；版本不一致的旧库会在 migrate 时丢弃重建。
 */
export const SCHEMA_VERSION = 27;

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

async function dropAllTables(raw: RawSql): Promise<void> {
  const tables = await raw.all<{ name: string }>(
    `SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
  );
  for (const { name } of tables) {
    await raw.exec(`DROP TABLE IF EXISTS "${name}"`);
  }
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

export async function migrate(raw: RawSql): Promise<void> {
  const current = await readVersion(raw);
  if (current === SCHEMA_VERSION) return;

  // v23 起便签属于纯增量功能：先补齐缺的列再执行完整 SCHEMA。
  // SCHEMA 里有依赖 sort_order 的索引，所以列必须早于建索引补上。
  if (current >= 23 && current < SCHEMA_VERSION) {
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
    await writeVersion(raw, SCHEMA_VERSION);
    return;
  }

  // 没有正式发行版，其余旧库一律视为废弃数据：直接重建当前结构。
  // 升、降级 App 都按当前 schema 为准，不再逐版本迁移。
  await dropAllTables(raw);
  await raw.exec(SCHEMA);
  await writeVersion(raw, SCHEMA_VERSION);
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
