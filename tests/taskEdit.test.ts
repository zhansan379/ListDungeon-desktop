import { describe, expect, it } from 'vitest';
import {
  completeTask,
  createTask,
  deleteTask,
  undoTaskComplete,
  updateTask,
} from '../src/data/commands/taskCommands';
import { listTaskItems } from '../src/data/services/taskService';
import { T0, ctxAt, openTestDb, DAY } from './helpers/testDb';

describe('task edit / delete', () => {
  it('updates title, difficulty, due date and note without changing XP', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '提交周报',
      difficulty: 'normal',
    });
    await completeTask(db, ctxAt(T0), { taskId: task.id });

    const updated = await updateTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
      title: '提交周报（修订）',
      difficulty: 'hard',
      dueAt: T0 + DAY,
      note: '先整理评审意见',
    });

    expect(updated).toMatchObject({
      title: '提交周报（修订）',
      difficulty: 'hard',
      due_at: T0 + DAY,
      note: '先整理评审意见',
      status: 'done',
      rev: 3,
    });

    const total = await db.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(20);

    const completion = await db.read((tx) =>
      tx.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM task_completion WHERE task_id = ? AND reversed_at IS NULL',
        [task.id],
      ),
    );
    expect(completion?.n).toBe(1);
  });

  it('rejects an empty title', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '回复邮件' });

    await expect(
      updateTask(db, ctxAt(T0), { taskId: task.id, title: '   ' }),
    ).rejects.toThrow('TASK_TITLE_REQUIRED');
  });

  it('deletes an open task without creating XP', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '晚间跑步' });

    await deleteTask(db, ctxAt(T0), task.id);

    expect(await listTaskItems(db, 'all')).toHaveLength(0);
    const events = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM action_event'),
    );
    expect(events?.n).toBe(0);
  });

  it('keeps XP and review history when deleting a completed task', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '整理评审意见' });
    await completeTask(db, ctxAt(T0), { taskId: task.id });

    await deleteTask(db, ctxAt(T0 + 1_000), task.id);

    expect(await listTaskItems(db, 'all')).toHaveLength(0);

    const total = await db.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(20);

    const completion = await db.read((tx) =>
      tx.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM task_completion WHERE task_id = ?',
        [task.id],
      ),
    );
    expect(completion?.n).toBe(1);
  });

  it('persists tags without changing XP', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '办理居留许可',
      difficulty: 'hard',
      tags: ['收尾阶段', '材料', '材料'],
    });

    expect(JSON.parse(task.tags)).toEqual(['收尾阶段', '材料']);

    const updated = await updateTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
      title: task.title,
      tags: ['等待回复'],
    });
    expect(JSON.parse(updated.tags)).toEqual(['等待回复']);

    const result = await completeTask(db, ctxAt(T0 + 2_000), {
      taskId: task.id,
    });
    expect(result.xp).toBe(40);
  });

  it('reuses the original reward when re-completing after difficulty change', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '提交周报',
      difficulty: 'normal',
    });

    await completeTask(db, ctxAt(T0), { taskId: task.id });
    await updateTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
      title: '提交周报',
      difficulty: 'hard',
    });
    await undoTaskComplete(db, ctxAt(T0 + 2_000), {
      occurrenceId: task.id,
    });

    const redo = await completeTask(db, ctxAt(T0 + 3_000), {
      taskId: task.id,
    });

    expect(redo.xp).toBe(20);
    const total = await db.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(20);
  });
});
