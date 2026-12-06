import type { RawSql } from '../driver';
import type { TaskTagRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';
import { enqueue } from '../commands/common';
import {
  isTaskTagColor,
  normalizeTaskTagName,
  parseTaskTags,
  resolveTaskTagColor,
  serializeTaskTags,
  type TaskTagColor,
} from '../../domain/taskMeta';

export interface TaskTagView {
  name: string;
  color: TaskTagColor;
  /** 未删除任务上的使用次数；0 表示这是一个还没有任务使用的独立标签 */
  count: number;
  /** 带该标签的任务最近一次写入时间，没有任务时为 0 */
  lastUsedAt: number;
}

const DELETED_TAGS_KEY = 'sync_deleted_tags';

async function readDeletedTags(tx: RawSql): Promise<string[]> {
  const row = await tx.get<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    [DELETED_TAGS_KEY],
  );
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

/** 读取标签删除墓碑；导出/导入需要据此避免把已删标签复活。 */
export async function readDeletedTaskTags(tx: RawSql): Promise<string[]> {
  return readDeletedTags(tx);
}

/** 记录标签删除墓碑，让后续快照也能传播删除。 */
export async function markTagDeleted(tx: RawSql, name: string): Promise<void> {
  const list = await readDeletedTags(tx);
  if (list.includes(name)) return;
  list.push(name);
  await tx.exec(
    `INSERT INTO meta(key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [DELETED_TAGS_KEY, JSON.stringify(list)],
  );
}

/** 新任务/改标签时把标签登记成独立定义，之后即使任务删光标签也还在。 */
async function cancelTagDelete(tx: RawSql, name: string): Promise<void> {
  await tx.exec('DELETE FROM outbox WHERE id = ?', [`tag_delete:${name}`]);
  const list = await readDeletedTags(tx);
  if (!list.includes(name)) return;
  const next = list.filter((item) => item !== name);
  await tx.exec('UPDATE meta SET value = ? WHERE key = ?', [
    JSON.stringify(next),
    DELETED_TAGS_KEY,
  ]);
}

export async function ensureTagRows(
  tx: RawSql,
  names: readonly string[],
  now: number,
): Promise<void> {
  const seen = new Set<string>();
  for (const raw of names) {
    const name = normalizeTaskTagName(raw);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    await tx.exec(
      `INSERT OR IGNORE INTO task_tag(name, color, created_at, updated_at)
       VALUES (?, '', ?, ?)`,
      [name, now, now],
    );
    const result = await tx.get<{ c: number }>('SELECT changes() AS c');
    if (Number(result?.c ?? 0) > 0) {
      await cancelTagDelete(tx, name);
    }
  }
}

interface TaskTagCountRow {
  tags: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

/**
 * 列出全部标签定义（包含 0 使用的空标签）并汇总使用情况。
 * 同时把旧数据里只存在于任务上的标签补登记进 task_tag。
 */
export async function listTaskTags(db: AppDatabase): Promise<TaskTagView[]> {
  return db.write(async (tx) => {
    const rows = await tx.all<TaskTagCountRow>(
      'SELECT tags, created_at, updated_at, deleted_at FROM task',
    );
    const counts = new Map<string, { count: number; lastUsedAt: number }>();

    for (const row of rows) {
      const active = row.deleted_at === null;
      const usedAt = Math.max(
        Number(row.updated_at) || 0,
        Number(row.created_at) || 0,
      );
      for (const tag of parseTaskTags(row.tags)) {
        const item = counts.get(tag);
        if (active) {
          if (item) {
            item.count += 1;
            item.lastUsedAt = Math.max(item.lastUsedAt, usedAt);
          } else {
            counts.set(tag, { count: 1, lastUsedAt: usedAt });
          }
        } else if (!item) {
          counts.set(tag, { count: 0, lastUsedAt: 0 });
        }
      }
    }

    const now = Date.now();
    await ensureTagRows(tx, [...counts.keys()], now);

    const definitions = await tx.all<TaskTagRow>(
      'SELECT * FROM task_tag ORDER BY name ASC',
    );
    return definitions
      .map((row): TaskTagView => {
        const stats = counts.get(row.name);
        return {
          name: row.name,
          color: resolveTaskTagColor(row.name, row.color),
          count: stats?.count ?? 0,
          lastUsedAt: stats?.lastUsedAt ?? 0,
        };
      })
      .sort(
        (a, b) =>
          b.count - a.count ||
          b.lastUsedAt - a.lastUsedAt ||
          (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      );
  });
}

export async function createTaskTag(
  db: AppDatabase,
  name: string,
  color?: TaskTagColor | null,
): Promise<void> {
  const value = normalizeTaskTagName(name);
  if (!value) throw new Error('TAG_NAME_REQUIRED');
  if (color != null && !isTaskTagColor(color))
    throw new Error('TAG_COLOR_INVALID');
  const now = Date.now();
  await db.write(async (tx) => {
    await tx.exec(
      `INSERT INTO task_tag(name, color, created_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         color = CASE
           WHEN excluded.color = '' THEN task_tag.color
           ELSE excluded.color
         END,
         updated_at = excluded.updated_at`,
      [value, color ?? '', now, now],
    );
    await enqueue(tx, 'entity', `task_tag:${value}`, now);
    await cancelTagDelete(tx, value);
  });
}

/**
 * 重命名标签，并同步所有任务上的标签名。
 * 目标名称已存在时视为合并：任务上的重复标签会被去重。
 */
export async function renameTaskTag(
  db: AppDatabase,
  from: string,
  to: string,
): Promise<void> {
  const source = normalizeTaskTagName(from);
  const target = normalizeTaskTagName(to);
  if (!target) throw new Error('TAG_NAME_REQUIRED');
  if (!source || source === target) return;

  await db.write(async (tx) => {
    const tasks = await tx.all<{ id: string; tags: string }>(
      'SELECT id, tags FROM task',
    );
    for (const task of tasks) {
      const current = parseTaskTags(task.tags);
      if (!current.includes(source)) continue;
      const next = serializeTaskTags(
        current.map((tag) => (tag === source ? target : tag)),
      );
      if (next === task.tags) continue;
      const now = Date.now();
      await tx.exec(
        'UPDATE task SET tags = ?, updated_at = ?, rev = rev + 1 WHERE id = ?',
        [next, now, task.id],
      );
      await enqueue(tx, 'entity', `task:${task.id}`, now);
    }

    const sourceRow = await tx.get<TaskTagRow>(
      'SELECT * FROM task_tag WHERE name = ?',
      [source],
    );
    const targetRow = await tx.get<TaskTagRow>(
      'SELECT * FROM task_tag WHERE name = ?',
      [target],
    );
    if (targetRow) {
      await tx.exec('DELETE FROM task_tag WHERE name = ?', [source]);
      await enqueue(tx, 'entity', `task_tag:${target}`, Date.now());
      await enqueue(tx, 'tag_delete', source, Date.now());
      await markTagDeleted(tx, source);
      await cancelTagDelete(tx, target);
      return;
    }
    if (sourceRow) {
      await tx.exec(
        'UPDATE task_tag SET name = ?, updated_at = ? WHERE name = ?',
        [target, Date.now(), source],
      );
      await enqueue(tx, 'entity', `task_tag:${target}`, Date.now());
      await enqueue(tx, 'tag_delete', source, Date.now());
      await markTagDeleted(tx, source);
      await cancelTagDelete(tx, target);
      return;
    }
    await ensureTagRows(tx, [target], Date.now());
    await enqueue(tx, 'entity', `task_tag:${target}`, Date.now());
    await cancelTagDelete(tx, target);
  });
}

/** 删除标签定义，并从所有任务上移除同名标签；返回受影响的活动任务数。 */
export async function deleteTaskTag(
  db: AppDatabase,
  name: string,
): Promise<number> {
  const value = normalizeTaskTagName(name);
  if (!value) return 0;

  return db.write(async (tx) => {
    const tasks = await tx.all<{
      id: string;
      tags: string;
      deleted_at: number | null;
    }>('SELECT id, tags, deleted_at FROM task');
    let affected = 0;
    for (const task of tasks) {
      const current = parseTaskTags(task.tags);
      if (!current.includes(value)) continue;
      if (task.deleted_at === null) affected += 1;
      const now = Date.now();
      await tx.exec(
        'UPDATE task SET tags = ?, updated_at = ?, rev = rev + 1 WHERE id = ?',
        [
          serializeTaskTags(current.filter((tag) => tag !== value)),
          now,
          task.id,
        ],
      );
      await enqueue(tx, 'entity', `task:${task.id}`, now);
    }
    await tx.exec('DELETE FROM task_tag WHERE name = ?', [value]);
    await enqueue(tx, 'tag_delete', value, Date.now());
    await markTagDeleted(tx, value);
    return affected;
  });
}

export async function setTaskTagColor(
  db: AppDatabase,
  name: string,
  color: TaskTagColor,
): Promise<void> {
  const value = normalizeTaskTagName(name);
  if (!value || !isTaskTagColor(color)) throw new Error('TAG_COLOR_INVALID');
  const now = Date.now();
  await db.write(async (tx) => {
    await tx.exec(
      `INSERT INTO task_tag(name, color, created_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET color = excluded.color, updated_at = excluded.updated_at`,
      [value, color, now, now],
    );
    await enqueue(tx, 'entity', `task_tag:${value}`, now);
    await cancelTagDelete(tx, value);
  });
}
