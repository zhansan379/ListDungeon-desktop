import { describe, expect, it } from 'vitest';
import { completeTask, createTask } from '../src/data/commands/taskCommands';
import { isTaskFuture, isTaskStarted } from '../src/domain/taskSchedule';
import { DAY, T0, ctxAt, openTestDb } from './helpers/testDb';

/** 2026-11-29 23:59 Asia/Shanghai，旧版本保存日期时的默认时刻 */
const T0_END_OF_DAY = T0 + (13 * 60 + 59) * 60 * 1000;

describe('task schedule date', () => {
  it('blocks a one-off task until its start date', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '交电费',
      startAt: T0 + DAY,
    });

    const early = await completeTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
    });
    expect(early.status).toBe('not_due');
    expect(early.xp).toBe(0);

    const onDay = await completeTask(db, ctxAt(T0 + DAY), { taskId: task.id });
    expect(onDay.status).toBe('completed');
    expect(onDay.xp).toBe(20);
  });

  it('allows completing on the start day even if the date is stored at 23:59', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '整理笔记',
      startAt: T0_END_OF_DAY,
    });

    const done = await completeTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
    });
    expect(done.status).toBe('completed');
  });

  it('does not block a task whose due date is in the future', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '月底前交报告',
      dueAt: T0 + DAY,
    });

    const done = await completeTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
    });
    expect(done.status).toBe('completed');
  });

  it('keeps a task without a date immediately available', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '随手记' });

    const done = await completeTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
    });
    expect(done.status).toBe('completed');
  });
});

describe('isTaskStarted / isTaskFuture', () => {
  it('treats a null date as started', () => {
    expect(isTaskStarted(null, T0, 'Asia/Shanghai')).toBe(true);
    expect(isTaskFuture(null, T0, 'Asia/Shanghai')).toBe(false);
  });

  it('compares by local day, not by instant', () => {
    const tz = 'Asia/Shanghai';
    expect(isTaskStarted(T0, T0, tz)).toBe(true);
    expect(isTaskStarted(T0_END_OF_DAY, T0, tz)).toBe(true);
    expect(isTaskStarted(T0 + 1, T0 + 1, tz)).toBe(true);
    expect(isTaskStarted(T0 + DAY, T0, tz)).toBe(false);
    expect(isTaskFuture(T0 + DAY, T0, tz)).toBe(true);
    expect(isTaskFuture(T0_END_OF_DAY, T0, tz)).toBe(false);
  });
});
