import { describe, expect, it } from 'vitest';
import { listTaskOverview } from '../src/data/services/taskService';
import { openTestDb, T0, DAY } from './helpers/testDb';

describe('listTaskOverview', () => {
  it('loads open + recent done, and counts older done separately', async () => {
    const { db } = await openTestDb();
    const cutoff = T0 - 6 * DAY;

    await db.write(async (tx) => {
      const rows: Array<
        [string, string, string, number, number, number | null]
      > = [
        ['open-a', '待完成 A', '["工作"]', T0 - DAY, T0 - DAY, null],
        ['open-b', '待完成 B', '["学习"]', T0 - DAY, T0 - DAY, null],
        [
          'done-recent',
          '最近完成',
          '["工作"]',
          T0 - 3 * DAY,
          T0 - 2 * DAY,
          T0 - 2 * DAY,
        ],
        [
          'done-old',
          '更早完成',
          '["生活"]',
          T0 - 12 * DAY,
          T0 - 10 * DAY,
          T0 - 10 * DAY,
        ],
        [
          'done-old-2',
          '更早完成 2',
          '["工作"]',
          T0 - 20 * DAY,
          T0 - 18 * DAY,
          T0 - 18 * DAY,
        ],
      ];
      for (const [id, title, tags, created, updated, completed] of rows) {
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
            id.startsWith('done') ? 'done' : 'open',
            0,
            created,
            updated,
            'dev-test',
            null,
            1,
            null,
            'none',
            tags,
          ],
        );
        if (completed !== null) {
          await tx.exec(
            `INSERT INTO task_completion (
               id, task_id, occurrence_id, completed_at, reversed_at,
               reward_event_id, reverse_event_id, spawned_task_id
             ) VALUES (?,?,?,?,?,?,?,?)`,
            [`c-${id}`, id, `o-${id}`, completed, null, null, null, null],
          );
        }
      }
      await tx.exec(
        `INSERT INTO task_step (
           id, task_id, title, done, sort_order, created_at, updated_at,
           updated_by, deleted_at, rev
         ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        ['step-a', 'open-a', '子步骤', 1, 0, T0, T0, 'dev-test', null, 1],
      );
    });

    const overview = await listTaskOverview(db, cutoff);

    expect(overview.tasks.map((task) => task.id).sort()).toEqual([
      'done-recent',
      'open-a',
      'open-b',
    ]);
    expect(overview.totalDoneCount).toBe(3);
    expect(overview.olderDoneCount).toBe(2);
    expect([...overview.olderDoneTags].sort()).toEqual([
      '["工作"]',
      '["生活"]',
    ]);
    expect(overview.tagCounts).toEqual([
      { tag: '工作', count: 3 },
      { tag: '学习', count: 1 },
      { tag: '生活', count: 1 },
    ]);

    const openA = overview.tasks.find((task) => task.id === 'open-a');
    expect(openA?.stepCount).toBe(1);
    expect(openA?.stepDone).toBe(1);
  });

  it('keeps a recently edited old task in the loaded rows but counts it as older', async () => {
    const { db } = await openTestDb();
    const cutoff = T0 - 6 * DAY;

    await db.write(async (tx) => {
      await tx.exec(
        `INSERT INTO task (
           id, title, note, difficulty, due_at, status, sort_order,
           created_at, updated_at, updated_by, deleted_at, rev,
           remind_at, repeat_rule, tags
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          'done-edited',
          '很早完成但刚编辑',
          null,
          'normal',
          null,
          'done',
          0,
          T0 - 40 * DAY,
          T0,
          'dev-test',
          null,
          1,
          null,
          'none',
          '["工作"]',
        ],
      );
      await tx.exec(
        `INSERT INTO task_completion (
           id, task_id, occurrence_id, completed_at, reversed_at,
           reward_event_id, reverse_event_id, spawned_task_id
         ) VALUES (?,?,?,?,?,?,?,?)`,
        [
          'c-edited',
          'done-edited',
          'o-edited',
          T0 - 30 * DAY,
          null,
          null,
          null,
          null,
        ],
      );
    });

    const overview = await listTaskOverview(db, cutoff);

    // updated_at 是完成时间的超集，所以这条会先被读出来，页面再按 completed_at 过滤。
    expect(overview.tasks.map((task) => task.id)).toEqual(['done-edited']);
    expect(overview.totalDoneCount).toBe(1);
    expect(overview.olderDoneCount).toBe(1);
    expect(overview.olderDoneTags).toEqual(['["工作"]']);
  });
});
