import { describe, expect, it } from 'vitest';
import {
  completeTask,
  createTask,
  undoTaskComplete,
} from '../src/data/commands/taskCommands';
import {
  readStreak,
  readTodaySummary,
} from '../src/data/services/statsService';
import { ctxAt, openTestDb, T0 } from './helpers/testDb';

describe('task → XP → level → undo', () => {
  it('AC-01: three normal tasks reach Lv.2 with 10/80', async () => {
    const { db } = await openTestDb();

    const first = await createTask(db, ctxAt(), { title: '提交周报' });
    const second = await createTask(db, ctxAt(), { title: '整理评审意见' });
    const third = await createTask(db, ctxAt(), { title: '回复邮件' });

    const r1 = await completeTask(db, ctxAt(T0 + 1_000), { taskId: first.id });
    expect(r1.status).toBe('completed');
    expect(r1.xp).toBe(20);
    expect(r1.levelAfter).toMatchObject({ level: 1, currentLevelXP: 20 });

    const r2 = await completeTask(db, ctxAt(T0 + 2_000), { taskId: second.id });
    expect(r2.levelAfter).toMatchObject({ level: 1, currentLevelXP: 40 });

    const r3 = await completeTask(db, ctxAt(T0 + 3_000), { taskId: third.id });
    expect(r3.levelBefore.level).toBe(1);
    expect(r3.levelAfter).toMatchObject({
      level: 2,
      currentLevelXP: 10,
      needXP: 80,
    });

    const total = await db.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(60);
  });

  it('does not grant XP twice for the same occurrence', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '回复邮件' });

    const first = await completeTask(db, ctxAt(T0), { taskId: task.id });
    expect(first.xp).toBe(20);

    const duplicate = await completeTask(db, ctxAt(T0 + 5_000), {
      taskId: task.id,
    });
    expect(duplicate.status).toBe('already');
    expect(duplicate.xp).toBe(0);
    expect(duplicate.eventId).toBe(first.eventId);

    const total = await db.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(20);
  });

  it('repairs an open task that still has an active completion', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '回复邮件' });
    const first = await completeTask(db, ctxAt(T0), { taskId: task.id });
    expect(first.status).toBe('completed');

    // 模拟导入/旧版本留下的「完成记录还在、任务状态却是 open」
    await db.write((tx) =>
      tx.exec(`UPDATE task SET status = 'open' WHERE id = ?`, [task.id]),
    );

    const repaired = await completeTask(db, ctxAt(T0 + 5_000), {
      taskId: task.id,
    });
    expect(repaired.status).toBe('already');
    expect(repaired.xp).toBe(0);

    const row = await db.read((tx) =>
      tx.get<{ status: string }>('SELECT status FROM task WHERE id = ?', [
        task.id,
      ]),
    );
    expect(row?.status).toBe('done');

    const total = await db.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(20);
  });

  it('AC-06: undo rolls back XP, level and stats; redo nets one reward', async () => {
    const { db } = await openTestDb();
    const first = await createTask(db, ctxAt(), { title: '提交周报' });
    const second = await createTask(db, ctxAt(), { title: '整理评审意见' });
    const third = await createTask(db, ctxAt(), { title: '回复邮件' });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: first.id });
    await completeTask(db, ctxAt(T0 + 2_000), { taskId: second.id });
    const thirdResult = await completeTask(db, ctxAt(T0 + 3_000), {
      taskId: third.id,
    });
    expect(thirdResult.levelAfter.level).toBe(2);

    const undo = await undoTaskComplete(db, ctxAt(T0 + 4_000), {
      occurrenceId: third.id,
    });
    expect(undo.status).toBe('reversed');
    expect(undo.xp).toBe(-20);
    expect(undo.levelBefore.level).toBe(2);
    expect(undo.levelAfter).toMatchObject({
      level: 1,
      currentLevelXP: 40,
      totalValidXP: 40,
    });

    const today = await readTodaySummary(db, '2026-11-29');
    expect(today).toMatchObject({
      taskCount: 2,
      reviewCount: 0,
      xpGained: 40,
      levelUpCount: 0,
      active: true,
    });
    expect(await readStreak(db, '2026-11-29')).toBe(1);

    const redo = await completeTask(db, ctxAt(T0 + 5_000), {
      taskId: third.id,
    });
    expect(redo.status).toBe('completed');
    expect(redo.xp).toBe(20);
    expect(redo.levelAfter).toMatchObject({ level: 2, currentLevelXP: 10 });

    const todayAfterRedo = await readTodaySummary(db, '2026-11-29');
    expect(todayAfterRedo.taskCount).toBe(3);
    expect(todayAfterRedo.xpGained).toBe(60);
    expect(todayAfterRedo.levelUpCount).toBe(1);

    const events = await db.read((tx) =>
      tx.all<{ type: string; xp: number; reverses_event_id: string | null }>(
        'SELECT type, xp, reverses_event_id FROM action_event ORDER BY seq ASC',
      ),
    );
    expect(events.map((event) => event.xp)).toEqual([20, 20, 20, -20, 20]);
    expect(events[3]?.reverses_event_id).toBeTruthy();
    expect(events[4]?.reverses_event_id).toBeNull();
  });

  it('undo is idempotent', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '晚间跑步' });
    await completeTask(db, ctxAt(T0), { taskId: task.id });

    const first = await undoTaskComplete(db, ctxAt(T0 + 1_000), {
      occurrenceId: task.id,
    });
    expect(first.status).toBe('reversed');

    const second = await undoTaskComplete(db, ctxAt(T0 + 2_000), {
      occurrenceId: task.id,
    });
    expect(second.status).toBe('noop');
    expect(second.xp).toBe(0);
  });
});
