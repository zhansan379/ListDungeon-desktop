import { describe, expect, it } from 'vitest';
import type { RawSql } from '../src/data/driver';
import { ACTIVE_FOCUS_META_KEY } from '../src/data/services/focusService';
import { resetUserData } from '../src/data/services/resetService';
import { openTestDb, T0 } from './helpers/testDb';

const CONTENT_TABLES = [
  'task',
  'task_completion',
  'task_step',
  'task_tag',
  'deck',
  'deck_group',
  'card',
  'memory_state',
  'review',
  'action_event',
  'daily_stat',
  'focus_session',
  'focus_break',
  'outbox',
  'sync_state',
  'server_change',
];

async function count(tx: RawSql, table: string): Promise<number> {
  const row = await tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(row?.n ?? 0);
}

describe('清空数据', () => {
  it('删除全部内容，保留设置与提醒台账', async () => {
    const { db } = await openTestDb();

    await db.write(async (tx) => {
      await tx.exec(
        `INSERT INTO task(id, title, created_at, updated_at, updated_by)
         VALUES ('t1', 'Task', ?, ?, 'dev-test')`,
        [T0, T0],
      );
      await tx.exec(
        `INSERT INTO task_step(id, task_id, title, created_at, updated_at, updated_by)
         VALUES ('s1', 't1', 'Step', ?, ?, 'dev-test')`,
        [T0, T0],
      );
      await tx.exec(
        `INSERT INTO task_tag(name, color, created_at, updated_at)
         VALUES ('tag', 'green', ?, ?)`,
        [T0, T0],
      );
      await tx.exec(
        `INSERT INTO task_completion(id, task_id, occurrence_id, completed_at)
         VALUES ('c1', 't1', 'o1', ?)`,
        [T0],
      );
      await tx.exec(
        `INSERT INTO deck_group(id, name, created_at, updated_at, updated_by)
         VALUES ('g1', 'Group', ?, ?, 'dev-test')`,
        [T0, T0],
      );
      await tx.exec(
        `INSERT INTO deck(id, name, created_at, updated_at, updated_by)
         VALUES ('d1', 'Deck', ?, ?, 'dev-test')`,
        [T0, T0],
      );
      await tx.exec(
        `INSERT INTO card(id, deck_id, front, back, created_at, updated_at, updated_by)
         VALUES ('k1', 'd1', 'Front', 'Back', ?, ?, 'dev-test')`,
        [T0, T0],
      );
      await tx.exec(
        `INSERT INTO memory_state(card_id, updated_at) VALUES ('k1', ?)`,
        [T0],
      );
      await tx.exec(
        `INSERT INTO review(
           id, card_id, schedule_id, next_schedule_id, rating, reviewed_at,
           algo_version, device_id
         ) VALUES ('r1', 'k1', 'sch1', 'sch2', 'good', ?, 'test', 'dev-test')`,
        [T0],
      );
      await tx.exec(
        `INSERT INTO action_event(
           event_id, type, source_type, source_id, dedupe_key, xp, occurred_at,
           local_date, tz, app_version, device_id, seq
         ) VALUES ('e1', 'task_complete', 'task', 't1', 'k1', 10, ?,
           '2026-11-29', 'Asia/Shanghai', 'test', 'dev-test', 1)`,
        [T0],
      );
      await tx.exec(
        `INSERT INTO daily_stat(local_date, task_count, xp_gained)
         VALUES ('2026-11-29', 1, 10)`,
      );
      await tx.exec(
        `INSERT INTO focus_session(
           id, task_title, mode, started_at, ended_at, duration_ms,
           local_date, tz, created_at, updated_at, updated_by
         ) VALUES ('f1', 'Task', 'countdown', ?, ?, 600000,
           '2026-11-29', 'Asia/Shanghai', ?, ?, 'dev-test')`,
        [T0, T0 + 600000, T0, T0],
      );
      await tx.exec(
        `INSERT INTO focus_break(
           id, task_title, planned_ms, actual_ms, started_at, ended_at,
           local_date, tz, created_at, updated_at, updated_by
         ) VALUES ('b1', 'Task', 300000, 300000, ?, ?,
           '2026-11-29', 'Asia/Shanghai', ?, ?, 'dev-test')`,
        [T0, T0 + 300000, T0, T0],
      );
      await tx.exec(
        `INSERT INTO outbox(id, kind, ref_id, created_at)
         VALUES ('o1', 'event', 'e1', ?)`,
        [T0],
      );
      await tx.exec(
        `INSERT INTO server_change(seq, kind, payload, applied_at)
         VALUES (9, 'task', '{}', ?)`,
        [T0],
      );
      await tx.exec(
        `INSERT OR REPLACE INTO meta(key, value) VALUES
           ('target_retention', '0.85'),
           ('reminder_schedule_v1', '[]'),
           (?, '{}')`,
        [ACTIVE_FOCUS_META_KEY],
      );
    });

    const before = await db.read(async (tx) => ({
      task: await count(tx, 'task'),
      taskTag: await count(tx, 'task_tag'),
      focus: await count(tx, 'focus_session'),
    }));
    expect(before).toEqual({ task: 1, taskTag: 1, focus: 1 });

    await resetUserData(db);

    const counts = await db.read(async (tx) => {
      const result: Record<string, number> = {};
      for (const table of CONTENT_TABLES) {
        result[table] = await count(tx, table);
      }
      return result;
    });
    expect(counts).toEqual(
      Object.fromEntries(CONTENT_TABLES.map((table) => [table, 0])),
    );

    const meta = await db.read(async (tx) => ({
      device: await tx.get<{ value: string }>(
        `SELECT value FROM meta WHERE key = 'device_id'`,
      ),
      retention: await tx.get<{ value: string }>(
        `SELECT value FROM meta WHERE key = 'target_retention'`,
      ),
      reminder: await tx.get<{ value: string }>(
        `SELECT value FROM meta WHERE key = 'reminder_schedule_v1'`,
      ),
      activeFocus: await tx.get<{ value: string }>(
        'SELECT value FROM meta WHERE key = ?',
        [ACTIVE_FOCUS_META_KEY],
      ),
    }));
    expect(meta.device?.value).toBe('dev-test');
    expect(meta.retention?.value).toBe('0.85');
    expect(meta.reminder?.value).toBe('[]');
    expect(meta.activeFocus).toBeUndefined();
  });
});
