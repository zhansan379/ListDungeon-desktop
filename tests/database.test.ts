import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AppDatabase } from '../src/data/sqlite/appDatabase';
import { SCHEMA_VERSION } from '../src/data/sqlite/migrate';
import { SCHEMA_V1 } from '../src/data/sqlite/schema';
import { NodeSqlDriver } from './helpers/nodeDriver';

const TASK_INSERT = `INSERT INTO task (
  id, title, note, difficulty, due_at, status, sort_order,
  created_at, updated_at, updated_by, deleted_at, rev
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`;

class NoPragmaDriver extends NodeSqlDriver {
  override async exec(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<void> {
    if (/^\s*PRAGMA/i.test(sql)) throw new Error('PRAGMA_UNSUPPORTED');
    return super.exec(sql, params);
  }

  override async get<T>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<T | undefined> {
    if (/^\s*PRAGMA/i.test(sql)) throw new Error('PRAGMA_UNSUPPORTED');
    return super.get<T>(sql, params);
  }
}

describe('AppDatabase', () => {
  it('rolls back the whole write on failure', async () => {
    const driver = new NodeSqlDriver();
    const db = await AppDatabase.open(driver, {
      deviceId: 'dev-test',
      appVersion: 'test',
    });

    await expect(
      db.write(async (tx) => {
        await tx.exec(TASK_INSERT, [
          't1',
          '半途失败',
          null,
          'normal',
          null,
          'open',
          0,
          1,
          1,
          'dev-test',
          null,
          1,
        ]);
        throw new Error('BOOM');
      }),
    ).rejects.toThrow('BOOM');

    const count = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM task'),
    );
    expect(count?.n).toBe(0);
    await db.close();
  });

  it('migrates once and preserves the device id on reopen', async () => {
    const file = join(
      tmpdir(),
      `listdungeon-${Date.now()}-${Math.random()}.db`,
    );

    const first = new NodeSqlDriver(file);
    const db = await AppDatabase.open(first, {
      deviceId: 'dev-first',
      appVersion: 'test',
    });
    const version = await db.read((tx) =>
      tx.get<{ user_version: number }>('PRAGMA user_version'),
    );
    expect(version?.user_version).toBe(SCHEMA_VERSION);
    await db.close();

    const second = new NodeSqlDriver(file);
    const reopened = await AppDatabase.open(second, {
      deviceId: 'dev-second',
      appVersion: 'test',
    });
    const device = await reopened.read((tx) =>
      tx.get<{ value: string }>(
        `SELECT value FROM meta WHERE key = 'device_id'`,
      ),
    );
    expect(device?.value).toBe('dev-first');

    const schema = await reopened.read((tx) =>
      tx.get<{ user_version: number }>('PRAGMA user_version'),
    );
    expect(schema?.user_version).toBe(SCHEMA_VERSION);

    await reopened.close();
    rmSync(file, { force: true });
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
  });

  it('deduplicates outbox entries and keeps a single sync cursor row', async () => {
    const driver = new NodeSqlDriver();
    const db = await AppDatabase.open(driver, {
      deviceId: 'dev-test',
      appVersion: 'test',
    });

    await db.write(async (tx) => {
      await tx.exec(
        `INSERT OR IGNORE INTO outbox(id, kind, ref_id, created_at) VALUES (?,?,?,?)`,
        ['event:e1', 'event', 'e1', 1],
      );
      await tx.exec(
        `INSERT OR IGNORE INTO outbox(id, kind, ref_id, created_at) VALUES (?,?,?,?)`,
        ['event:e1', 'event', 'e1', 2],
      );
    });

    const outbox = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox'),
    );
    expect(outbox?.n).toBe(1);

    const sync = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM sync_state'),
    );
    expect(sync?.n).toBe(1);
    await db.close();
  });

  it('opens without PRAGMA support and records schema version in meta', async () => {
    const driver = new NoPragmaDriver();
    const db = await AppDatabase.open(driver, {
      deviceId: 'dev-no-pragma',
      appVersion: 'test',
    });

    const version = await db.read((tx) =>
      tx.get<{ value: string }>(
        `SELECT value FROM meta WHERE key = 'schema_version'`,
      ),
    );
    expect(version?.value).toBe(String(SCHEMA_VERSION));

    const table = await db.read((tx) =>
      tx.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'action_event'`,
      ),
    );
    expect(table?.name).toBe('action_event');

    await db.close();
  });

  it('migrates a v1 database to the current schema and backfills first review time', async () => {
    const driver = new NodeSqlDriver();
    await driver.exec('PRAGMA foreign_keys = ON');
    await driver.exec(SCHEMA_V1);
    await driver.exec('PRAGMA user_version = 1');

    await driver.exec(
      `INSERT INTO memory_state (
         card_id, last_interval_days, due_at, schedule_id,
         last_rating, review_count, stability, difficulty, retrievability, updated_at
       ) VALUES ('c1',1,2000,'s1','good',1,NULL,NULL,NULL,1000)`,
    );
    await driver.exec(
      `INSERT INTO review (
         id, card_id, schedule_id, next_schedule_id, rating, reviewed_at,
         elapsed_days, scheduled_interval_days, review_duration_ms,
         stability_before, stability_after,
         difficulty_before, difficulty_after, next_due_at,
         is_reward_eligible, algo_version, device_id
       ) VALUES ('r1','c1','s1','s2','good',1000,
         NULL,NULL,NULL,NULL,NULL,NULL,NULL,2000,1,'mvp/v1','dev')`,
    );

    const db = await AppDatabase.open(driver, {
      deviceId: 'dev-migrate',
      appVersion: 'test',
    });

    const version = await db.read((tx) =>
      tx.get<{ user_version: number }>('PRAGMA user_version'),
    );
    expect(version?.user_version).toBe(SCHEMA_VERSION);

    const reviewColumns = await db.read((tx) =>
      tx.all<{ name: string }>('PRAGMA table_info(review)'),
    );
    expect(reviewColumns.map((column) => column.name)).toContain('local_date');

    const cardColumns = await db.read((tx) =>
      tx.all<{ name: string }>('PRAGMA table_info(card)'),
    );
    expect(cardColumns.map((column) => column.name)).toContain('is_favorite');

    const deckColumns = await db.read((tx) =>
      tx.all<{ name: string }>('PRAGMA table_info(deck)'),
    );
    expect(deckColumns.map((column) => column.name)).toContain('builtin_id');
    expect(deckColumns.map((column) => column.name)).toContain(
      'builtin_version',
    );
    expect(cardColumns.map((column) => column.name)).toContain('chapter_id');
    expect(cardColumns.map((column) => column.name)).toContain('sort_order');
    expect(cardColumns.map((column) => column.name)).toContain(
      'favorite_order',
    );

    const taskColumns = await db.read((tx) =>
      tx.all<{ name: string }>('PRAGMA table_info(task)'),
    );
    expect(taskColumns.map((column) => column.name)).toContain('remind_at');
    expect(taskColumns.map((column) => column.name)).toContain('repeat_rule');
    expect(taskColumns.map((column) => column.name)).toContain('start_at');
    expect(taskColumns.map((column) => column.name)).toContain('tags');

    const stateColumns = await db.read((tx) =>
      tx.all<{ name: string }>('PRAGMA table_info(memory_state)'),
    );
    expect(stateColumns.map((column) => column.name)).toContain(
      'study_added_local_date',
    );

    const stepTable = await db.read((tx) =>
      tx.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'task_step'`,
      ),
    );
    expect(stepTable?.name).toBe('task_step');

    const focusColumns = await db.read((tx) =>
      tx.all<{ name: string }>('PRAGMA table_info(focus_session)'),
    );
    expect(focusColumns.map((column) => column.name)).toContain('overtime_ms');
    expect(focusColumns.map((column) => column.name)).toContain(
      'suggested_break_ms',
    );

    const focusBreakTable = await db.read((tx) =>
      tx.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'focus_break'`,
      ),
    );
    expect(focusBreakTable?.name).toBe('focus_break');

    const state = await db.read((tx) =>
      tx.get<{ first_reviewed_at: number | null }>(
        'SELECT first_reviewed_at FROM memory_state WHERE card_id = ?',
        ['c1'],
      ),
    );
    expect(state?.first_reviewed_at).toBe(1000);

    await db.close();
  });
});
