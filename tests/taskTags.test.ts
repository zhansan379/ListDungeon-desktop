import { describe, expect, it } from 'vitest';
import { createTask, deleteTask } from '../src/data/commands/taskCommands';
import { listTaskTagUsage } from '../src/data/services/taskService';
import {
  createTaskTag,
  deleteTaskTag,
  listTaskTags,
  renameTaskTag,
  setTaskTagColor,
} from '../src/data/services/tagService';
import { parseTaskTags } from '../src/domain/taskMeta';
import { DAY, T0, ctxAt, openTestDb } from './helpers/testDb';

describe('task tag definitions', () => {
  it('keeps a tag after its last task is deleted', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(T0), {
      title: '读论文',
      tags: ['阅读'],
    });
    await deleteTask(db, ctxAt(T0 + DAY), task.id);

    const tags = await listTaskTags(db);
    expect(tags.find((item) => item.name === '阅读')).toMatchObject({
      count: 0,
      lastUsedAt: 0,
    });
  });

  it('lets a tag exist before any task uses it', async () => {
    const { db } = await openTestDb();
    await createTaskTag(db, '灵感');

    const tags = await listTaskTags(db);
    expect(tags).toEqual([
      expect.objectContaining({ name: '灵感', count: 0, lastUsedAt: 0 }),
    ]);
  });

  it('renames every task tag and merges into an existing name', async () => {
    const { db } = await openTestDb();
    const first = await createTask(db, ctxAt(T0), {
      title: '整理笔记',
      tags: ['学习', '工作'],
    });
    const second = await createTask(db, ctxAt(T0), {
      title: '背单词',
      tags: ['学习'],
    });

    await renameTaskTag(db, '学习', '工作');

    const rows = await db.read((tx) =>
      tx.all<{ id: string; tags: string }>('SELECT id, tags FROM task'),
    );
    const byId = new Map(rows.map((row) => [row.id, row.tags]));
    expect(parseTaskTags(byId.get(first.id))).toEqual(['工作']);
    expect(parseTaskTags(byId.get(second.id))).toEqual(['工作']);

    const tags = await listTaskTags(db);
    expect(tags.map((item) => item.name)).toEqual(['工作']);
    expect(tags[0]).toMatchObject({ count: 2 });
  });

  it('removes a tag from tasks and definitions together', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(T0), {
      title: '写方案',
      tags: ['临时', '保留'],
    });

    expect(await deleteTaskTag(db, '临时')).toBe(1);

    const row = await db.read((tx) =>
      tx.get<{ tags: string }>('SELECT tags FROM task WHERE id = ?', [task.id]),
    );
    expect(parseTaskTags(row?.tags)).toEqual(['保留']);
    expect((await listTaskTags(db)).map((item) => item.name)).toEqual(['保留']);
  });

  it('stores a chosen color and falls back to auto colors', async () => {
    const { db } = await openTestDb();
    await createTaskTag(db, '重点', 'purple');

    const tags = await listTaskTags(db);
    expect(tags[0]?.color).toBe('purple');

    await setTaskTagColor(db, '重点', 'blue');
    expect((await listTaskTags(db))[0]?.color).toBe('blue');
  });
});

describe('task tag usage', () => {
  it('orders by count then recent use, and keeps tags from deleted tasks', async () => {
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

    expect(usage.map((item) => item.tag)).toEqual(['学习', '工作', '阅读']);
    expect(usage[0]).toMatchObject({ count: 2, lastUsedAt: T0 + DAY });
    expect(usage[1]).toMatchObject({ count: 1, lastUsedAt: T0 });
    expect(usage[2]).toMatchObject({ count: 0, lastUsedAt: 0 });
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
