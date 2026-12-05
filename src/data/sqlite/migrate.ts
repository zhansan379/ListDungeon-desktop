import type { RawSql } from '../driver';
import { SCHEMA_V1 } from './schema';

export const SCHEMA_VERSION = 23;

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
    // meta 表在 v1 建表前不存在
  }
}

async function addColumnIfMissing(
  raw: RawSql,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  try {
    await raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/duplicate column/i.test(message)) throw error;
  }
}

export async function migrate(raw: RawSql): Promise<void> {
  const current = await readVersion(raw);

  if (current > SCHEMA_VERSION) {
    throw new Error(`DB_SCHEMA_TOO_NEW:${current}`);
  }

  if (current < 1) {
    await raw.exec(SCHEMA_V1);
    await writeVersion(raw, 1);
  }

  if (current < 2) {
    // v2：记录复习发生时的本地日期，并给每张卡保存首次复习时间，
    // 用于计算“今日新卡上限”和后续统计。
    await addColumnIfMissing(
      raw,
      'review',
      'local_date',
      "TEXT NOT NULL DEFAULT ''",
    );
    await addColumnIfMissing(
      raw,
      'memory_state',
      'first_reviewed_at',
      'INTEGER',
    );
    await addColumnIfMissing(
      raw,
      'memory_state',
      'first_review_local_date',
      'TEXT',
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_memory_first_new
         ON memory_state(first_review_local_date)`,
    );
    await raw.exec(
      `UPDATE memory_state
       SET first_reviewed_at = (
         SELECT MIN(r.reviewed_at) FROM review r WHERE r.card_id = memory_state.card_id
       )
       WHERE first_reviewed_at IS NULL AND review_count > 0`,
    );
    await writeVersion(raw, 2);
  }

  if (current < 3) {
    // v3：卡片收藏。
    await addColumnIfMissing(
      raw,
      'card',
      'is_favorite',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_card_favorite ON card(is_favorite)`,
    );
    await writeVersion(raw, 3);
  }

  if (current < 4) {
    // v4：技能分支（复用 deck.parent_id）与卡片手动排序。
    await addColumnIfMissing(raw, 'card', 'chapter_id', 'TEXT');
    await addColumnIfMissing(
      raw,
      'card',
      'sort_order',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_card_order ON card(deck_id, sort_order)`,
    );
    await writeVersion(raw, 4);
  }

  if (current < 5) {
    // v5：任务提醒/重复、多步骤待办、重复任务的下期实例关联。
    await addColumnIfMissing(raw, 'task', 'remind_at', 'INTEGER');
    await addColumnIfMissing(
      raw,
      'task',
      'repeat_rule',
      "TEXT NOT NULL DEFAULT 'none'",
    );
    await addColumnIfMissing(raw, 'task_completion', 'spawned_task_id', 'TEXT');
    await raw.exec(
      `CREATE TABLE IF NOT EXISTS task_step (
         id         TEXT PRIMARY KEY,
         task_id    TEXT NOT NULL,
         title      TEXT NOT NULL,
         done       INTEGER NOT NULL DEFAULT 0,
         sort_order INTEGER NOT NULL DEFAULT 0,
         created_at INTEGER NOT NULL,
         updated_at INTEGER NOT NULL,
         updated_by TEXT NOT NULL,
         deleted_at INTEGER,
         rev        INTEGER NOT NULL DEFAULT 1
       )`,
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_task_step
         ON task_step(task_id, sort_order)`,
    );
    await writeVersion(raw, 5);
  }

  if (current < 6) {
    // v6：收藏夹手动排序（与技能系内的 sort_order 分开）。
    await addColumnIfMissing(
      raw,
      'card',
      'favorite_order',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_card_favorite_order
         ON card(is_favorite, favorite_order)`,
    );
    await writeVersion(raw, 6);
  }

  if (current < 7) {
    // v7：任务自定义标签；标签以 JSON 数组保存。
    await addColumnIfMissing(raw, 'task', 'tags', "TEXT NOT NULL DEFAULT '[]'");
    await writeVersion(raw, 7);
  }

  if (current < 8) {
    // v8：卡片学习卡池状态；复习 XP 归属到技能系（牌组）。
    await addColumnIfMissing(
      raw,
      'memory_state',
      'in_study_pool',
      'INTEGER NOT NULL DEFAULT 1',
    );
    await addColumnIfMissing(raw, 'action_event', 'deck_id', 'TEXT');
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_event_deck ON action_event(deck_id)`,
    );
    await raw.exec(
      `UPDATE action_event
       SET deck_id = (
         SELECT c.deck_id
         FROM review r JOIN card c ON c.id = r.card_id
         WHERE r.id = action_event.source_id
       )
       WHERE source_type = 'review' AND deck_id IS NULL`,
    );
    await writeVersion(raw, 8);
  }

  if (current < 9) {
    // v9：记录卡片加入学习卡池的本地日期，用于每日新卡。
    await addColumnIfMissing(
      raw,
      'memory_state',
      'study_added_local_date',
      'TEXT',
    );
    await writeVersion(raw, 9);
  }

  if (current < 10) {
    // v10：内置技能系来源标识与版本，用于稳定去重和内容更新。
    await addColumnIfMissing(raw, 'deck', 'builtin_id', 'TEXT');
    await addColumnIfMissing(
      raw,
      'deck',
      'builtin_version',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await writeVersion(raw, 10);
  }

  if (current < 11) {
    // v11：FSRS 记忆参数。
    // 旧数据用当前间隔近似稳定性（目标保留率 0.90 时间隔≈stability），
    // 难度取中值，遗忘次数和最近复习时间从复习记录回填。
    await addColumnIfMissing(
      raw,
      'memory_state',
      'fsrs_state',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await addColumnIfMissing(
      raw,
      'memory_state',
      'fsrs_lapses',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await addColumnIfMissing(
      raw,
      'memory_state',
      'fsrs_last_review',
      'INTEGER',
    );
    await raw.exec(
      `UPDATE memory_state SET
         stability = COALESCE(stability, MAX(last_interval_days, 1)),
         difficulty = COALESCE(difficulty, 5),
         fsrs_state = 2,
         fsrs_lapses = (
           SELECT COUNT(*) FROM review r
           WHERE r.card_id = memory_state.card_id AND r.rating = 'again'
         ),
         fsrs_last_review = (
           SELECT MAX(r.reviewed_at) FROM review r
           WHERE r.card_id = memory_state.card_id
         )
       WHERE review_count > 0`,
    );
    await writeVersion(raw, 11);
  }

  if (current < 12) {
    // v12：单轮上限默认值从 20 调整为 30，仅迁移仍是旧默认值的库。
    await raw.exec(
      `UPDATE meta SET value = '30'
       WHERE key = 'review_round_limit' AND value = '20'`,
    );
    await writeVersion(raw, 12);
  }

  if (current < 13) {
    // v13：学习计划改为每日新学上限 / 每日复习上限 / 新学是否占用复习上限。
    // 旧的「单轮上限」不再使用，直接移除。
    await raw.exec(
      `INSERT OR IGNORE INTO meta(key, value) VALUES
         ('review_daily_limit', '100'),
         ('new_card_counts_in_review_limit', '1')`,
    );
    await raw.exec(`DELETE FROM meta WHERE key = 'review_round_limit'`);
    await writeVersion(raw, 13);
  }

  if (current < 14) {
    // v14：主页只加载「待完成 + 最近 7 天已完成」，需要按任务查完成时间、
    // 按状态和时间过滤任务；补两个索引避免历史任务变多后全表扫描。
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_completion_task
         ON task_completion(task_id, completed_at)`,
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_task_status_updated
         ON task(status, updated_at)`,
    );
    await writeVersion(raw, 14);
  }

  if (current < 15) {
    // v15：技能系列表按 deck 汇总复习经验，覆盖索引避免每次回表读 xp。
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_event_deck_type_xp
         ON action_event(deck_id, type, xp)`,
    );
    await writeVersion(raw, 15);
  }

  if (current < 16) {
    // v16：复习上限改为默认跟随「每天新学」自动计算（×10），删除已废弃的开关。
    await raw.exec(
      `INSERT OR IGNORE INTO meta(key, value) VALUES ('review_limit_auto', '1')`,
    );
    await raw.exec(
      `DELETE FROM meta WHERE key = 'new_card_counts_in_review_limit'`,
    );
    await writeVersion(raw, 16);
  }

  if (current < 17) {
    // v17：四象限。NULL = 未分类，旧任务不强行归类。
    await addColumnIfMissing(raw, 'task', 'quadrant', 'TEXT');
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_task_quadrant
         ON task(status, quadrant, sort_order)`,
    );
    await writeVersion(raw, 17);
  }

  if (current < 18) {
    // v18：技能系分组。deck.group_id 为空表示未分组。
    await raw.exec(
      `CREATE TABLE IF NOT EXISTS deck_group (
         id         TEXT PRIMARY KEY,
         name       TEXT NOT NULL,
         sort_order INTEGER NOT NULL DEFAULT 0,
         created_at INTEGER NOT NULL,
         updated_at INTEGER NOT NULL,
         updated_by TEXT NOT NULL,
         deleted_at INTEGER,
         rev        INTEGER NOT NULL DEFAULT 1
       )`,
    );
    await addColumnIfMissing(raw, 'deck', 'group_id', 'TEXT');
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_deck_group_order
         ON deck(group_id, sort_order)`,
    );
    await writeVersion(raw, 18);
  }

  if (current < 19) {
    // v19：任务专注计时。focus_session 只追加不修改，segments 记录实际专注区间，
    // 暂停与后台时间不计入统计；daily_stat 增加专注轮数，让「只专注」的一天也算活跃。
    await raw.exec(
      `CREATE TABLE IF NOT EXISTS focus_session (
         id          TEXT PRIMARY KEY,
         task_id     TEXT,
         task_title  TEXT NOT NULL,
         tags        TEXT NOT NULL DEFAULT '[]',
         mode        TEXT NOT NULL,
         planned_ms  INTEGER NOT NULL DEFAULT 0,
         started_at  INTEGER NOT NULL,
         ended_at    INTEGER NOT NULL,
         duration_ms INTEGER NOT NULL,
         segments    TEXT NOT NULL DEFAULT '[]',
         local_date  TEXT NOT NULL,
         tz          TEXT NOT NULL,
         completed   INTEGER NOT NULL DEFAULT 0,
         created_at  INTEGER NOT NULL,
         updated_at  INTEGER NOT NULL,
         updated_by  TEXT NOT NULL,
         deleted_at  INTEGER,
         rev         INTEGER NOT NULL DEFAULT 1
       )`,
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_focus_started
         ON focus_session(started_at)`,
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_focus_task
         ON focus_session(task_id, started_at)`,
    );
    await addColumnIfMissing(
      raw,
      'daily_stat',
      'focus_count',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await writeVersion(raw, 19);
  }

  if (current < 20) {
    // v20：心流 overtime 与按专注时长折算的休息。
    // 休息单独建表，不计入专注时长/XP，统计里只做汇总。
    await addColumnIfMissing(
      raw,
      'focus_session',
      'overtime_ms',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await addColumnIfMissing(
      raw,
      'focus_session',
      'suggested_break_ms',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await raw.exec(
      `CREATE TABLE IF NOT EXISTS focus_break (
         id           TEXT PRIMARY KEY,
         task_id      TEXT,
         task_title   TEXT NOT NULL,
         suggested_ms INTEGER NOT NULL DEFAULT 0,
         planned_ms   INTEGER NOT NULL,
         actual_ms    INTEGER NOT NULL,
         started_at   INTEGER NOT NULL,
         ended_at     INTEGER NOT NULL,
         local_date   TEXT NOT NULL,
         tz           TEXT NOT NULL,
         completed    INTEGER NOT NULL DEFAULT 0,
         created_at   INTEGER NOT NULL,
         updated_at   INTEGER NOT NULL,
         updated_by   TEXT NOT NULL,
         deleted_at   INTEGER,
         rev          INTEGER NOT NULL DEFAULT 1
       )`,
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_focus_break_started
         ON focus_break(started_at)`,
    );
    await writeVersion(raw, 20);
  }

  if (current < 21) {
    // v21：开始日期与截止日期分离。
    // 旧数据的截止日同时承担开始日，迁移时给未来任务复制一份，保持原有「未来」分组。
    await addColumnIfMissing(raw, 'task', 'start_at', 'INTEGER');
    await raw.exec(
      `UPDATE task
       SET start_at = due_at
       WHERE start_at IS NULL AND due_at IS NOT NULL AND due_at > ?`,
      [Date.now()],
    );
    await raw.exec(
      `CREATE INDEX IF NOT EXISTS ix_task_start ON task(status, start_at)`,
    );
    await writeVersion(raw, 21);
  }

  if (current < 22) {
    // v22：标签成为独立定义，可以没有任务也能存在。
    // 任务仍只存标签名，旧数据由 listTaskTags 首次读取时自动补登记。
    await raw.exec(
      `CREATE TABLE IF NOT EXISTS task_tag (
         name       TEXT PRIMARY KEY,
         color      TEXT NOT NULL DEFAULT '',
         created_at INTEGER NOT NULL,
         updated_at INTEGER NOT NULL
       )`,
    );
    await writeVersion(raw, 22);
  }

  if (current < 23) {
    // v23：任务色。创建任务时随机分配、之后固定，日历里用于区分任务；
    // 旧数据留空，由 taskColorOf 按 id 稳定映射，不在这里回填。
    await addColumnIfMissing(raw, 'task', 'color', "TEXT NOT NULL DEFAULT ''");
    await writeVersion(raw, 23);
  }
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
