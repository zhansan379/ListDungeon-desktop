import type { RawSql } from '../driver';
import { SCHEMA } from './schema';

/**
 * 预发布阶段：不做历史版本兼容。
 * 结构变更时直接改 schema.ts 并 +1；版本不一致的旧库会在 migrate 时丢弃重建。
 */
export const SCHEMA_VERSION = 26;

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

export async function migrate(raw: RawSql): Promise<void> {
  const current = await readVersion(raw);
  if (current === SCHEMA_VERSION) return;

  // v23 → v24 只新增便签表，属于纯增量变更：执行一遍 CREATE IF NOT EXISTS
  // 就能升级，不必为了两张新表清掉用户已有的任务/技能/专注数据。
  if (current === 23) {
    await raw.exec(SCHEMA);
    await writeVersion(raw, SCHEMA_VERSION);
    return;
  }

  // v24 -> v26：便签看板需要记住拖动后的顺序与画布坐标。
  // 旧便签默认为 0 / NULL，会继续按更新时间倒序展示；不销毁任何已有数据。
  if (current === 24) {
    await raw.exec(
      'ALTER TABLE note ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0',
    );
    await raw.exec('ALTER TABLE note ADD COLUMN pos_x INTEGER');
    await raw.exec('ALTER TABLE note ADD COLUMN pos_y INTEGER');
    await raw.exec(
      'ALTER TABLE note ADD COLUMN z_index INTEGER NOT NULL DEFAULT 0',
    );
    await raw.exec(
      'CREATE INDEX IF NOT EXISTS ix_note_group_order ON note(group_id, sort_order)',
    );
    await writeVersion(raw, SCHEMA_VERSION);
    return;
  }

  // v25 -> v26：自由画布需要保存便签位置和遮挡层级。
  if (current === 25) {
    await raw.exec('ALTER TABLE note ADD COLUMN pos_x INTEGER');
    await raw.exec('ALTER TABLE note ADD COLUMN pos_y INTEGER');
    await raw.exec(
      'ALTER TABLE note ADD COLUMN z_index INTEGER NOT NULL DEFAULT 0',
    );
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
