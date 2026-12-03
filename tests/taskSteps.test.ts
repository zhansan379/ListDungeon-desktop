import { describe, expect, it } from 'vitest';
import {
  createTask,
  deleteTask,
  toggleTaskStep,
  updateTask,
} from '../src/data/commands/taskCommands';
import { listTaskItems, getTaskDetail } from '../src/data/services/taskService';
import { T0, ctxAt, openTestDb } from './helpers/testDb';

describe('task steps', () => {
  it('creates steps and toggles them without granting XP', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '写周报',
      steps: [{ title: '整理数据' }, { title: '写结论' }],
    });

    let items = await listTaskItems(db);
    const item = items.find((entry) => entry.id === task.id);
    expect(item?.stepCount).toBe(2);
    expect(item?.stepDone).toBe(0);

    const firstStep = item?.steps[0];
    expect(
      await toggleTaskStep(db, ctxAt(T0 + 1_000), firstStep?.id ?? ''),
    ).toBe(1);

    items = await listTaskItems(db);
    expect(items[0]?.stepDone).toBe(1);

    const total = await db.read((tx) =>
      tx.get<{ total: number }>(
        'SELECT COALESCE(SUM(xp), 0) AS total FROM action_event',
      ),
    );
    expect(total?.total).toBe(0);
  });

  it('adds, edits and removes steps through updateTask', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '整理评审意见',
      steps: [{ title: '收集意见' }, { title: '分类' }],
    });

    const before = (await listTaskItems(db))[0];
    expect(before?.steps).toHaveLength(2);
    const first = before?.steps[0];

    await updateTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
      title: '整理评审意见',
      steps: [
        { id: first?.id, title: '收集并分类意见', done: true },
        { title: '安排跟进' },
      ],
    });

    const after = (await listTaskItems(db))[0];
    expect(after?.stepCount).toBe(2);
    expect(after?.steps[0]?.title).toBe('收集并分类意见');
    expect(after?.steps[0]?.done).toBe(1);
    expect(after?.steps[1]?.title).toBe('安排跟进');
  });

  it('tombstones steps when the task is deleted', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '晚间跑步',
      steps: [{ title: '换装备' }],
    });

    await deleteTask(db, ctxAt(T0 + 1_000), task.id);

    const steps = await db.read((tx) =>
      tx.all<{ deleted_at: number | null }>(
        'SELECT deleted_at FROM task_step WHERE task_id = ?',
        [task.id],
      ),
    );
    expect(steps).toHaveLength(1);
    expect(steps[0]?.deleted_at).not.toBeNull();
  });

  it('loads a task detail with its steps for the editor page', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '写周报',
      note: '先整理数据',
      repeatRule: 'weekly',
      steps: [{ title: '整理数据' }, { title: '写结论' }],
    });

    const detail = await getTaskDetail(db, task.id);
    expect(detail).toMatchObject({
      title: '写周报',
      note: '先整理数据',
      repeat_rule: 'weekly',
      stepCount: 2,
      stepDone: 0,
    });
    expect(detail?.steps.map((step) => step.title)).toEqual([
      '整理数据',
      '写结论',
    ]);
    expect(await getTaskDetail(db, 'missing')).toBeNull();
  });
});
