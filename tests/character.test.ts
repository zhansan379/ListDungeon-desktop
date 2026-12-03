import { describe, expect, it } from 'vitest';
import {
  completeTask,
  createTask,
  undoTaskComplete,
} from '../src/data/commands/taskCommands';
import { readCharacter } from '../src/data/services/characterService';
import { listTaskItems } from '../src/data/services/taskService';
import { ctxAt, openTestDb, T0 } from './helpers/testDb';

describe('quest page data', () => {
  it('lists open tasks first and restores original order after undo', async () => {
    const { db } = await openTestDb();
    const a = await createTask(db, ctxAt(), { title: 'A' });
    const b = await createTask(db, ctxAt(), { title: 'B' });
    const c = await createTask(db, ctxAt(), { title: 'C' });

    const initial = await listTaskItems(db, 'all');
    expect(initial.map((task) => task.title)).toEqual(['A', 'B', 'C']);

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: b.id });

    const afterComplete = await listTaskItems(db, 'all');
    expect(afterComplete.map((task) => task.title)).toEqual(['A', 'C', 'B']);
    expect(afterComplete.filter((task) => task.status === 'done')).toHaveLength(
      1,
    );

    await undoTaskComplete(db, ctxAt(T0 + 2_000), { occurrenceId: b.id });

    const afterUndo = await listTaskItems(db, 'all');
    expect(afterUndo.map((task) => task.title)).toEqual(['A', 'B', 'C']);
    expect(afterUndo.every((task) => task.status === 'open')).toBe(true);

    // 保证任务 ID 没有被重排逻辑意外改写
    expect(new Set(afterUndo.map((task) => task.id))).toEqual(
      new Set([a.id, b.id, c.id]),
    );
  });

  it('reads level, today stats and streak in one snapshot', async () => {
    const { db } = await openTestDb();

    const empty = await readCharacter(db, '2026-11-29');
    expect(empty.level).toMatchObject({ level: 1, currentLevelXP: 0 });
    expect(empty.today).toMatchObject({ taskCount: 0, xpGained: 0 });
    expect(empty.streak).toBe(0);

    const first = await createTask(db, ctxAt(), { title: '提交周报' });
    const second = await createTask(db, ctxAt(), { title: '整理评审意见' });
    const third = await createTask(db, ctxAt(), { title: '回复邮件' });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: first.id });
    await completeTask(db, ctxAt(T0 + 2_000), { taskId: second.id });
    await completeTask(db, ctxAt(T0 + 3_000), { taskId: third.id });

    const snapshot = await readCharacter(db, '2026-11-29');
    expect(snapshot.level).toMatchObject({
      level: 2,
      currentLevelXP: 10,
      needXP: 80,
      totalValidXP: 60,
    });
    expect(snapshot.today).toMatchObject({
      taskCount: 3,
      reviewCount: 0,
      xpGained: 60,
      levelUpCount: 1,
      active: true,
    });
    expect(snapshot.streak).toBe(1);
  });
});
