import { describe, expect, it } from 'vitest';
import { createTask, deleteTask } from '../src/data/commands/taskCommands';
import { listTaskTagUsage } from '../src/data/services/taskService';
import { DAY, T0, ctxAt, openTestDb } from './helpers/testDb';

describe('task tag usage', () => {
  it('orders by count then recent use, and skips deleted tasks', async () => {
    const { db } = await openTestDb();
    await createTask(db, ctxAt(T0), {
      title: '整理笔记',
      tags: ['学习', '工作'],
    });
    await createTask(db, ctxAt(T0 + DAY), { title: '背单词', tags: ['学习'] });
    const deleted = await createTask(db, ctxAt(T0 + 2 * DAY), {
      title: '读论文',
      tags: ['学习', '阅读'],
    });
    await deleteTask(db, ctxAt(T0 + 3 * DAY), deleted.id);

    const usage = await listTaskTagUsage(db);

    expect(usage.map((item) => item.tag)).toEqual(['学习', '工作']);
    expect(usage[0]).toMatchObject({ count: 2, lastUsedAt: T0 + DAY });
    expect(usage[1]).toMatchObject({ count: 1, lastUsedAt: T0 });
  });

  it('caps the suggestion list', async () => {
    const { db } = await openTestDb();
    await createTask(db, ctxAt(T0), {
      title: '多标签',
      tags: ['a', 'b', 'c', 'd'],
    });

    expect(await listTaskTagUsage(db, 2)).toHaveLength(2);
    expect(await listTaskTagUsage(db, 0)).toHaveLength(0);
  });
});
