/**
 * 当前数据库结构（schema v29）。
 *
 * 预发布阶段不做历史版本兼容：结构变更时直接修改本文件并 bump
 * migrate.ts 里的 SCHEMA_VERSION，旧库会在 migrate 时被丢弃重建。
 * 正式发行后若要保留用户数据，再改回逐版本迁移。
 *
 * 不使用 STRICT / JSON1 / 生成列，兼容 Android 10+ 自带 SQLite。
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  note        TEXT,
  difficulty  TEXT NOT NULL DEFAULT 'normal',
  due_at      INTEGER,
  status      TEXT NOT NULL DEFAULT 'open',
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  updated_by  TEXT NOT NULL,
  deleted_at  INTEGER,
  rev         INTEGER NOT NULL DEFAULT 1,
  remind_at   INTEGER,
  repeat_rule TEXT NOT NULL DEFAULT 'none',
  tags        TEXT NOT NULL DEFAULT '[]',
  quadrant    TEXT,
  start_at    INTEGER,
  color       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_task_due ON task(status, due_at);
CREATE INDEX IF NOT EXISTS ix_task_status_updated ON task(status, updated_at);
CREATE INDEX IF NOT EXISTS ix_task_quadrant ON task(status, quadrant, sort_order);
CREATE INDEX IF NOT EXISTS ix_task_start ON task(status, start_at);

CREATE TABLE IF NOT EXISTS task_completion (
  id               TEXT PRIMARY KEY,
  task_id          TEXT NOT NULL,
  occurrence_id    TEXT NOT NULL,
  completed_at     INTEGER NOT NULL,
  reversed_at      INTEGER,
  reward_event_id  TEXT,
  reverse_event_id TEXT,
  spawned_task_id  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_completion_active
  ON task_completion(occurrence_id) WHERE reversed_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_completion_task
  ON task_completion(task_id, completed_at);

CREATE TABLE IF NOT EXISTS task_step (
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
);
CREATE INDEX IF NOT EXISTS ix_task_step ON task_step(task_id, sort_order);

CREATE TABLE IF NOT EXISTS task_tag (
  name       TEXT PRIMARY KEY,
  color      TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS deck (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  parent_id       TEXT,
  builtin_id      TEXT,
  builtin_version INTEGER NOT NULL DEFAULT 0,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  updated_by      TEXT NOT NULL,
  deleted_at      INTEGER,
  rev             INTEGER NOT NULL DEFAULT 1,
  group_id        TEXT
);
CREATE INDEX IF NOT EXISTS ix_deck_group_order ON deck(group_id, sort_order);

CREATE TABLE IF NOT EXISTS deck_group (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  deleted_at INTEGER,
  rev        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS card (
  id             TEXT PRIMARY KEY,
  deck_id        TEXT NOT NULL,
  front          TEXT NOT NULL,
  back           TEXT NOT NULL,
  source         TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  updated_by     TEXT NOT NULL,
  deleted_at     INTEGER,
  rev            INTEGER NOT NULL DEFAULT 1,
  is_favorite    INTEGER NOT NULL DEFAULT 0,
  chapter_id     TEXT,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  favorite_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_card_deck ON card(deck_id, deleted_at);
CREATE INDEX IF NOT EXISTS ix_card_favorite ON card(is_favorite);
CREATE INDEX IF NOT EXISTS ix_card_order ON card(deck_id, sort_order);
CREATE INDEX IF NOT EXISTS ix_card_favorite_order
  ON card(is_favorite, favorite_order);

CREATE TABLE IF NOT EXISTS memory_state (
  card_id                TEXT PRIMARY KEY,
  last_interval_days     REAL NOT NULL DEFAULT 0,
  due_at                 INTEGER,
  schedule_id            TEXT,
  last_rating            TEXT,
  review_count           INTEGER NOT NULL DEFAULT 0,
  stability              REAL,
  difficulty             REAL,
  retrievability         REAL,
  updated_at             INTEGER NOT NULL,
  in_study_pool          INTEGER NOT NULL DEFAULT 1,
  study_added_local_date TEXT,
  first_reviewed_at      INTEGER,
  first_review_local_date TEXT,
  fsrs_state             INTEGER NOT NULL DEFAULT 0,
  fsrs_lapses            INTEGER NOT NULL DEFAULT 0,
  fsrs_last_review       INTEGER
);
CREATE INDEX IF NOT EXISTS ix_memory_due ON memory_state(due_at);
CREATE INDEX IF NOT EXISTS ix_memory_first_new
  ON memory_state(first_review_local_date);

CREATE TABLE IF NOT EXISTS review (
  id                      TEXT PRIMARY KEY,
  card_id                 TEXT NOT NULL,
  schedule_id             TEXT NOT NULL,
  next_schedule_id        TEXT NOT NULL,
  rating                  TEXT NOT NULL,
  reviewed_at             INTEGER NOT NULL,
  elapsed_days            REAL,
  scheduled_interval_days REAL,
  review_duration_ms      INTEGER,
  stability_before        REAL,
  stability_after         REAL,
  difficulty_before       REAL,
  difficulty_after        REAL,
  next_due_at             INTEGER,
  is_reward_eligible      INTEGER NOT NULL DEFAULT 0,
  algo_version            TEXT NOT NULL,
  device_id               TEXT NOT NULL,
  local_date              TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_review_card_schedule ON review(card_id, schedule_id);
CREATE INDEX IF NOT EXISTS ix_review_card_time ON review(card_id, reviewed_at);

CREATE TABLE IF NOT EXISTS action_event (
  event_id          TEXT PRIMARY KEY,
  type              TEXT NOT NULL,
  source_type       TEXT NOT NULL,
  source_id         TEXT NOT NULL,
  deck_id           TEXT,
  dedupe_key        TEXT NOT NULL,
  xp                INTEGER NOT NULL,
  occurred_at       INTEGER NOT NULL,
  local_date        TEXT NOT NULL,
  tz                TEXT NOT NULL,
  reverses_event_id TEXT,
  algo_version      TEXT,
  app_version       TEXT NOT NULL,
  device_id         TEXT NOT NULL,
  seq               INTEGER NOT NULL,
  payload           TEXT,
  synced_at         INTEGER
);
CREATE INDEX IF NOT EXISTS ix_event_date ON action_event(local_date);
CREATE INDEX IF NOT EXISTS ix_event_dedupe ON action_event(dedupe_key);
CREATE INDEX IF NOT EXISTS ix_event_deck ON action_event(deck_id);
CREATE INDEX IF NOT EXISTS ix_event_deck_type_xp
  ON action_event(deck_id, type, xp);
CREATE UNIQUE INDEX IF NOT EXISTS ux_event_device_seq
  ON action_event(device_id, seq);

CREATE TABLE IF NOT EXISTS daily_stat (
  local_date     TEXT PRIMARY KEY,
  task_count     INTEGER NOT NULL DEFAULT 0,
  review_count   INTEGER NOT NULL DEFAULT 0,
  xp_gained      INTEGER NOT NULL DEFAULT 0,
  level_up_count INTEGER NOT NULL DEFAULT 0,
  active_flag    INTEGER NOT NULL DEFAULT 0,
  focus_count    INTEGER NOT NULL DEFAULT 0
);

-- 口述练习记录：只在本机保留，用于成长页统计和复盘；不进备份/同步。
CREATE TABLE IF NOT EXISTS answer_attempt (
  id            TEXT PRIMARY KEY,
  card_id       TEXT NOT NULL,
  question      TEXT NOT NULL DEFAULT '',
  answer        TEXT NOT NULL DEFAULT '',
  verdict_tone  TEXT NOT NULL DEFAULT 'partial',
  verdict_line  TEXT NOT NULL DEFAULT '',
  rewrite       TEXT NOT NULL DEFAULT '',
  answer_chars  INTEGER NOT NULL DEFAULT 0,
  asr_source    TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  local_date    TEXT NOT NULL,
  tz            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_answer_attempt_date
  ON answer_attempt(local_date);
CREATE INDEX IF NOT EXISTS ix_answer_attempt_card
  ON answer_attempt(card_id, created_at);

CREATE TABLE IF NOT EXISTS focus_session (
  id                 TEXT PRIMARY KEY,
  task_id            TEXT,
  task_title         TEXT NOT NULL,
  tags               TEXT NOT NULL DEFAULT '[]',
  mode               TEXT NOT NULL,
  planned_ms         INTEGER NOT NULL DEFAULT 0,
  started_at         INTEGER NOT NULL,
  ended_at           INTEGER NOT NULL,
  duration_ms        INTEGER NOT NULL,
  segments           TEXT NOT NULL DEFAULT '[]',
  local_date         TEXT NOT NULL,
  tz                 TEXT NOT NULL,
  completed          INTEGER NOT NULL DEFAULT 0,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  updated_by         TEXT NOT NULL,
  deleted_at         INTEGER,
  rev                INTEGER NOT NULL DEFAULT 1,
  overtime_ms        INTEGER NOT NULL DEFAULT 0,
  suggested_break_ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_focus_started ON focus_session(started_at);
CREATE INDEX IF NOT EXISTS ix_focus_task ON focus_session(task_id, started_at);

CREATE TABLE IF NOT EXISTS focus_break (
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
);
CREATE INDEX IF NOT EXISTS ix_focus_break_started ON focus_break(started_at);

CREATE TABLE IF NOT EXISTS note_group (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS note (
  id         TEXT PRIMARY KEY,
  group_id   TEXT,
  content    TEXT NOT NULL DEFAULT '',
  color      TEXT NOT NULL DEFAULT 'yellow',
  sort_order INTEGER NOT NULL DEFAULT 0,
  pos_x      INTEGER,
  pos_y      INTEGER,
  z_index    INTEGER NOT NULL DEFAULT 0,
  -- 自由画布上手动拖出的宽度；NULL = 按内容自动撑开
  width      INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  -- 同步比较用时间戳：拖拽排序/画布位置不改 updated_at，但必须推进同步版本。
  sync_at    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_note_group ON note(group_id, updated_at);
CREATE INDEX IF NOT EXISTS ix_note_updated ON note(updated_at);
CREATE INDEX IF NOT EXISTS ix_note_group_order ON note(group_id, sort_order);

CREATE TABLE IF NOT EXISTS outbox (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  ref_id     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_outbox_ref ON outbox(kind, ref_id);

CREATE TABLE IF NOT EXISTS sync_state (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  cursor       INTEGER NOT NULL DEFAULT 0,
  last_sync_at INTEGER,
  last_error   TEXT
);

CREATE TABLE IF NOT EXISTS server_change (
  seq        INTEGER PRIMARY KEY,
  kind       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  applied_at INTEGER NOT NULL
);
`;
