import { describe, expect, it } from 'vitest';
import {
  attachTaskRelations,
  listTaskItems,
  listTaskRows,
} from '../src/data/services/taskService';
import { DAY, openTestDb, T0 } from './helpers/testDb';

async function seedTasks(db: Awaited<ReturnType<typeof openTestDb>>['db']) {
  await db.write(async (tx) => {
    for (const [id, title, status, created] of [
      ['open-a', '待完成 A', 'open', T0 - DAY],
      ['open-b', '待完成 B', 'open', T0],
      ['done-a', '已完成 A', 'done', T0 - 2 * DAY],
    ] as const) {
      await tx.exec(
        `INSERT INTO task (
           id, title, note, difficulty, due_at, status, sort_order,
           created_at, updated_at, updated_by, deleted_at, rev,
           remind_at, repeat_rule, tags
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          title,
          null,
          'normal',
          null,
          status,
          0,
          created,
          created,
          'dev-test',
          null,
          1,
          null,
          'none',
          '[]',
        ],
      );
    }
    await tx.exec(
      `INSERT INTO task_step (
         id, task_id, title, done, sort_order, created_at, updated_at,
         updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ['step-a', 'open-a', '子步骤', 0, 0, T0, T0, 'dev-test', null, 1],
    );
    await tx.exec(
      `INSERT INTO task_completion (
         id, task_id, occurrence_id, completed_at, reversed_at,
         reward_event_id, reverse_event_id, spawned_task_id
       ) VALUES (?,?,?,?,?,?,?,?)`,
      ['c-done-a', 'done-a', 'o-done-a', T0 - DAY, null, null, null, null],
    );
  });
}

describe('listTaskRows / attachTaskRelations', () => {
  it('reads task rows without relations and keeps open tasks first', async () => {
    const { db } = await openTestDb();
    await seedTasks(db);

    const rows = await listTaskRows(db, 'all');

    expect(rows.map((row) => row.id)).toEqual(['open-a', 'open-b', 'done-a']);
    // 轻量列表不应该带上子任务，避免过滤前为整库附加关联数据。
    const first = rows[0];
    expect(first && 'steps' in first).toBe(false);
  });

  it('attaches steps and completion only for the given rows', async () => {
    const { db } = await openTestDb();
    await seedTasks(db);

    const all = await listTaskRows(db, 'all');
    const detail = await db.read((tx) =>
      attachTaskRelations(
        tx,
        all.filter((row) => row.id !== 'open-b'),
      ),
    );

    const openA = detail.find((row) => row.id === 'open-a');
    const doneA = detail.find((row) => row.id === 'done-a');
    expect(openA?.stepCount).toBe(1);
    expect(openA?.steps.map((step) => step.id)).toEqual(['step-a']);
    expect(doneA?.completed_at).toBe(T0 - DAY);
  });

  it('keeps listTaskItems output equivalent to attaching relations to all rows', async () => {
    const { db } = await openTestDb();
    await seedTasks(db);

    const items = await listTaskItems(db, 'all');
    const rows = await listTaskRows(db, 'all');

    expect(items.map((item) => item.id)).toEqual(rows.map((row) => row.id));
    expect(items.every((item) => Array.isArray(item.steps))).toBe(true);
  });
});
