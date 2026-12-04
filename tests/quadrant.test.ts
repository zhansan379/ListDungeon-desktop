import { describe, expect, it } from 'vitest';
import {
  completeTask,
  createTask,
  setTaskQuadrant,
  setTasksQuadrant,
  updateTask,
} from '../src/data/commands/taskCommands';
import { listTaskItems } from '../src/data/services/taskService';
import {
  exportBundle,
  importBundle,
  parseBundle,
  serializeBundle,
} from '../src/data/transfer/exportImport';
import {
  groupByQuadrant,
  matchesQuadrantFilter,
  parseQuadrant,
  summarizeQuadrants,
} from '../src/domain/quadrant';
import { DAY, T0, ctxAt, openTestDb } from './helpers/testDb';

describe('quadrant', () => {
  it('creates and updates a task quadrant without touching XP', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '写季度总结',
      quadrant: 'q2',
    });

    expect(task.quadrant).toBe('q2');

    await setTaskQuadrant(db, ctxAt(T0 + 1_000), task.id, 'q1');
    const [updated] = await listTaskItems(db, 'open');
    expect(updated?.quadrant).toBe('q1');

    const events = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM action_event'),
    );
    expect(events?.n).toBe(0);
  });

  it('moves multiple tasks into a quadrant in one batch', async () => {
    const { db } = await openTestDb();
    const first = await createTask(db, ctxAt(), { title: '批量任务 A' });
    const second = await createTask(db, ctxAt(), { title: '批量任务 B' });

    const count = await setTasksQuadrant(
      db,
      ctxAt(T0 + 1_000),
      [first.id, second.id, first.id],
      'q2',
    );

    expect(count).toBe(2);
    const items = await listTaskItems(db, 'all');
    expect(items.filter((task) => task.quadrant === 'q2')).toHaveLength(2);

    const events = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM action_event'),
    );
    expect(events?.n).toBe(0);
  });

  it('keeps the quadrant when updateTask omits it and clears it on null', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '整理书架',
      quadrant: 'q3',
    });

    const kept = await updateTask(db, ctxAt(T0 + 1_000), {
      taskId: task.id,
      title: '整理书架（客厅）',
    });
    expect(kept.quadrant).toBe('q3');

    const cleared = await updateTask(db, ctxAt(T0 + 2_000), {
      taskId: task.id,
      title: '整理书架（客厅）',
      quadrant: null,
    });
    expect(cleared.quadrant).toBeNull();
  });

  it('inherits the quadrant when a repeating task spawns the next one', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), {
      title: '每日复盘',
      repeatRule: 'daily',
      quadrant: 'q4',
    });

    const result = await completeTask(db, ctxAt(T0), { taskId: task.id });
    expect(result.status).toBe('completed');

    const open = await listTaskItems(db, 'open');
    expect(open).toHaveLength(1);
    expect(open[0]?.quadrant).toBe('q4');
  });

  it('round-trips the quadrant through export / import', async () => {
    const { db: source } = await openTestDb('dev-a');
    const task = await createTask(source, ctxAt(), {
      title: '准备发布',
      quadrant: 'q1',
    });

    const bundle = await exportBundle(source, ctxAt(T0 + DAY));
    expect(bundle.data.task[0]?.quadrant).toBe('q1');

    const parsed = parseBundle(serializeBundle(bundle));
    const { db: target } = await openTestDb('dev-b');
    await importBundle(target, parsed);

    const [imported] = await listTaskItems(target, 'open');
    expect(imported?.quadrant).toBe('q1');
    expect(imported?.id).toBe(task.id);
  });

  it('groups q1-q4 and puts missing or invalid values into unclassified', () => {
    const groups = groupByQuadrant([
      { quadrant: 'q1' },
      { quadrant: 'q2' },
      { quadrant: 'q2' },
      { quadrant: 'q4' },
      { quadrant: null },
      { quadrant: 'Q1' },
      { quadrant: 'unknown' },
    ]);

    expect(groups.map((group) => group.key)).toEqual([
      'q1',
      'q2',
      'q3',
      'q4',
      null,
    ]);
    expect(groups.map((group) => group.tasks.length)).toEqual([1, 2, 0, 1, 3]);
    expect(parseQuadrant('Q1')).toBeNull();
    expect(parseQuadrant('q3')).toBe('q3');
  });

  it('summarizes and filters quadrant buckets for the widget and switcher', () => {
    const tasks = [
      { quadrant: 'q1' },
      { quadrant: 'q2' },
      { quadrant: 'q2' },
      { quadrant: 'q4' },
      { quadrant: null },
      { quadrant: 'unknown' },
    ];

    const summary = summarizeQuadrants(tasks);
    expect(summary.counts).toEqual({ q1: 1, q2: 2, q3: 0, q4: 1 });
    expect(summary.unclassified).toBe(2);

    expect(
      tasks.filter((task) => matchesQuadrantFilter(task, 'q2')),
    ).toHaveLength(2);
    expect(
      tasks.filter((task) => matchesQuadrantFilter(task, 'unclassified')),
    ).toHaveLength(2);
  });
});
