import { describe, expect, it } from 'vitest';
import {
  TASK_COLOR_IDS,
  isTaskColor,
  taskColorOf,
} from '../src/domain/taskColor';
import { completeTask, createTask } from '../src/data/commands/taskCommands';
import { listTaskItems } from '../src/data/services/taskService';
import { T0, ctxAt, openTestDb } from './helpers/testDb';

describe('task color', () => {
  it('falls back to a stable color based on the task id', () => {
    const first = taskColorOf(null, 'task-abc');
    expect(first).toBe(taskColorOf('', 'task-abc'));
    expect(first).toBe(taskColorOf('not-a-color', 'task-abc'));
    expect(TASK_COLOR_IDS).toContain(first);
  });

  it('assigns a palette color when a task is created', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '随机配色' });
    expect(isTaskColor(task.color)).toBe(true);

    const items = await listTaskItems(db);
    expect(items[0]?.color).toBe(task.color);
  });

  it('keeps the same color on the next repeating occurrence', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '每天同一色',
      repeatRule: 'daily',
      startAt: T0,
    });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: task.id });

    const open = await listTaskItems(db, 'open');
    expect(open).toHaveLength(1);
    expect(open[0]?.color).toBe(task.color);
  });
});
