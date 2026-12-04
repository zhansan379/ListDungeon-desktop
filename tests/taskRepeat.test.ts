import { describe, expect, it } from 'vitest';
import {
  completeTask,
  createTask,
  undoTaskComplete,
} from '../src/data/commands/taskCommands';
import { listTaskItems } from '../src/data/services/taskService';
import { DAY, T0, ctxAt, openTestDb } from './helpers/testDb';

describe('repeating tasks', () => {
  it('spawns the next daily instance and requires it to be due', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '背单词',
      repeatRule: 'daily',
      dueAt: T0,
      steps: [{ title: '背 20 个' }],
    });

    const done = await completeTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
    });
    expect(done.status).toBe('completed');
    expect(done.xp).toBe(20);

    const items = await listTaskItems(db);
    const open = items.find((item) => item.status === 'open');
    expect(open).toBeDefined();
    expect(open?.id).not.toBe(task.id);
    expect(open?.due_at).toBe(T0 + DAY);
    expect(open?.repeat_rule).toBe('daily');
    expect(open?.stepCount).toBe(1);
    expect(open?.stepDone).toBe(0);

    const tooEarly = await completeTask(db, ctxAt(T0 + 2_000), {
      taskId: open?.id ?? '',
    });
    expect(tooEarly.status).toBe('not_due');
    expect(tooEarly.xp).toBe(0);
  });

  it('removes the spawned instance when the completion is undone', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '晨间复盘',
      repeatRule: 'daily',
      dueAt: T0,
    });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: task.id });
    expect((await listTaskItems(db, 'open')).length).toBe(1);

    const undo = await undoTaskComplete(db, ctxAt(T0 + 2_000), {
      occurrenceId: `${task.id}:2026-11-29`,
    });
    expect(undo.status).toBe('reversed');

    const open = await listTaskItems(db, 'open');
    expect(open).toHaveLength(1);
    expect(open[0]?.id).toBe(task.id);
    expect(open[0]?.status).toBe('open');

    const total = await db.read((tx) =>
      tx.get<{ total: number }>(
        'SELECT COALESCE(SUM(xp), 0) AS total FROM action_event',
      ),
    );
    expect(total?.total).toBe(0);
  });

  it('undoes the latest completion by taskId (UI path)', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '午间散步',
      repeatRule: 'daily',
      dueAt: T0,
    });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: task.id });
    const undo = await undoTaskComplete(db, ctxAt(T0 + 2_000), {
      taskId: task.id,
    });

    expect(undo.status).toBe('reversed');
    expect(undo.xp).toBe(-20);
    const open = await listTaskItems(db, 'open');
    expect(open).toHaveLength(1);
    expect(open[0]?.id).toBe(task.id);
    expect(open[0]?.status).toBe('open');
  });

  it('does not spawn for one-off or bare custom rules', async () => {
    const { db } = await openTestDb();
    const oneOff = await createTask(db, ctxAt(), { title: '一次性' });
    const custom = await createTask(db, ctxAt(), {
      title: '自定义重复',
      repeatRule: 'custom',
      dueAt: T0,
    });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: oneOff.id });
    await completeTask(db, ctxAt(T0 + 1_000), { taskId: custom.id });

    const open = await listTaskItems(db, 'open');
    expect(open).toHaveLength(0);
  });

  it('spawns a custom interval instance', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '每两天复盘',
      repeatRule: 'custom:2:day',
      dueAt: T0,
    });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: task.id });

    const open = await listTaskItems(db, 'open');
    expect(open).toHaveLength(1);
    expect(open[0]?.due_at).toBe(T0 + 2 * DAY);
    expect(open[0]?.repeat_rule).toBe('custom:2:day');
  });

  it('advances the start date and keeps the deadline offset', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '每周计划',
      repeatRule: 'weekly',
      startAt: T0,
      dueAt: T0 + 2 * DAY,
    });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: task.id });

    const open = (await listTaskItems(db, 'open'))[0];
    expect(open?.start_at).toBe(T0 + 7 * DAY);
    expect(open?.due_at).toBe(T0 + 9 * DAY);

    const early = await completeTask(db, ctxAt(T0 + 2_000), {
      taskId: open?.id ?? '',
    });
    expect(early.status).toBe('not_due');
  });
});
