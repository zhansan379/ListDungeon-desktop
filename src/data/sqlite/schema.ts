/**
 * SQLite schema v1。
 * 不使用 STRICT / JSON1 / 生成列，兼容 Android 10+ 自带 SQLite。
 */
export const SCHEMA_V1 = `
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
  rev         INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ix_task_due ON task(status, due_at);

CREATE TABLE IF NOT EXISTS task_completion (
  id               TEXT PRIMARY KEY,
  task_id          TEXT NOT NULL,
  occurrence_id    TEXT NOT NULL,
  completed_at     INTEGER NOT NULL,
  reversed_at      INTEGER,
  reward_event_id  TEXT,
  reverse_event_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_completion_active
  ON task_completion(occurrence_id) WHERE reversed_at IS NULL;

CREATE TABLE IF NOT EXISTS deck (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  parent_id            TEXT,
  builtin_id           TEXT,
  builtin_version      INTEGER NOT NULL DEFAULT 0,
  sort_order           INTEGER NOT NULL DEFAULT 0,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL,
  updated_by           TEXT NOT NULL,
  deleted_at           INTEGER,
  rev                  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS card (
  id         TEXT PRIMARY KEY,
  deck_id    TEXT NOT NULL,
  front      TEXT NOT NULL,
  back       TEXT NOT NULL,
  source     TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  deleted_at INTEGER,
  rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ix_card_deck ON card(deck_id, deleted_at);

CREATE TABLE IF NOT EXISTS memory_state (
  card_id            TEXT PRIMARY KEY,
  last_interval_days REAL NOT NULL DEFAULT 0,
  due_at             INTEGER,
  schedule_id        TEXT,
  last_rating        TEXT,
  review_count       INTEGER NOT NULL DEFAULT 0,
  stability          REAL,
  difficulty         REAL,
  retrievability     REAL,
  updated_at         INTEGER NOT NULL,
  in_study_pool      INTEGER NOT NULL DEFAULT 1,
  study_added_local_date TEXT
);
CREATE INDEX IF NOT EXISTS ix_memory_due ON memory_state(due_at);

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
  device_id               TEXT NOT NULL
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_event_device_seq ON action_event(device_id, seq);

CREATE TABLE IF NOT EXISTS daily_stat (
  local_date      TEXT PRIMARY KEY,
  task_count      INTEGER NOT NULL DEFAULT 0,
  review_count    INTEGER NOT NULL DEFAULT 0,
  xp_gained       INTEGER NOT NULL DEFAULT 0,
  level_up_count  INTEGER NOT NULL DEFAULT 0,
  active_flag     INTEGER NOT NULL DEFAULT 0
);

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
