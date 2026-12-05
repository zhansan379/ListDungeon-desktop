import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  getMemoryState,
  recordReview,
  toggleCardFavorite,
} from '../src/data/commands/skillCommands';
import { completeTask, createTask } from '../src/data/commands/taskCommands';
import {
  recordFocusBreak,
  recordFocusSession,
} from '../src/data/commands/focusCommands';
import { readTodaySummary } from '../src/data/services/statsService';
import { listTaskTags, createTaskTag } from '../src/data/services/tagService';
import {
  exportBundle,
  importBundle,
  parseBundle,
  serializeBundle,
} from '../src/data/transfer/exportImport';
import { DAY, ctxAt, openTestDb, T0 } from './helpers/testDb';
import { SCHEMA_VERSION } from '../src/data/sqlite/migrate';

async function seed(db: Awaited<ReturnType<typeof openTestDb>>['db']) {
  const task = await createTask(db, ctxAt(), {
    title: '提交周报',
    difficulty: 'hard',
    tags: ['收尾阶段'],
  });
  await completeTask(db, ctxAt(T0 + 1_000), { taskId: task.id });

  const deck = await createDeck(db, ctxAt(), { name: '产品设计' });
  const card = await createCard(db, ctxAt(), {
    deckId: deck.id,
    front: '什么是间隔效应？',
    back: '分散复习更容易形成长期记忆。',
  });
  const review = await recordReview(db, ctxAt(T0 + 2_000), {
    cardId: card.id,
    rating: 'good',
  });
  await toggleCardFavorite(db, ctxAt(T0 + 3_000), card.id);

  return { task, deck, card, review };
}

describe('export / import', () => {
  it('round-trips events, level, tasks and memory state', async () => {
    const { db: source } = await openTestDb('dev-a');
    const { card, review, task } = await seed(source);

    const bundle = await exportBundle(source, ctxAt(T0 + DAY));
    expect(bundle.format).toBe('listdungeon.export');
    expect(bundle.data.actionEvent).toHaveLength(2);
    expect(bundle.data.review).toHaveLength(1);

    const json = serializeBundle(bundle);
    const parsed = parseBundle(json);

    const { db: target } = await openTestDb('dev-b');
    const summary = await importBundle(target, parsed);

    expect(summary.eventsAdded).toBe(2);
    expect(summary.reviewsAdded).toBe(1);
    expect(summary.completionsAdded).toBe(1);
    expect(summary.entitiesUpdated).toBe(3); // task + deck + card

    const total = await target.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(44); // 40 task + 4 review

    const state = await getMemoryState(target, card.id);
    expect(state).toMatchObject({
      last_interval_days: review.intervalDays,
      review_count: 1,
      due_at: review.dueAt,
      schedule_id: review.nextScheduleId,
      last_rating: 'good',
      in_study_pool: 1,
    });

    const importedCard = await target.read((tx) =>
      tx.get<{ is_favorite: number }>(
        'SELECT is_favorite FROM card WHERE id = ?',
        [card.id],
      ),
    );
    expect(importedCard?.is_favorite).toBe(1);

    const importedTask = await target.read((tx) =>
      tx.get<{ tags: string }>('SELECT tags FROM task WHERE id = ?', [task.id]),
    );
    expect(importedTask?.tags).toBe('["收尾阶段"]');

    const today = await readTodaySummary(target, '2026-11-29');
    expect(today).toMatchObject({
      taskCount: 1,
      reviewCount: 1,
      xpGained: 44,
      active: true,
    });
  });

  it('is idempotent when importing the same bundle twice', async () => {
    const { db: source } = await openTestDb('dev-a');
    await seed(source);
    const parsed = parseBundle(
      serializeBundle(await exportBundle(source, ctxAt(T0 + DAY))),
    );

    const { db: target } = await openTestDb('dev-b');
    const first = await importBundle(target, parsed);
    const second = await importBundle(target, parsed);

    expect(first.eventsAdded).toBe(2);
    expect(second.eventsAdded).toBe(0);
    expect(second.reviewsAdded).toBe(0);
    expect(second.completionsAdded).toBe(0);
    expect(second.skipped).toBeGreaterThan(0);

    const total = await target.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(44);
  });

  it('replace mode clears local data first', async () => {
    const { db: source } = await openTestDb('dev-a');
    await seed(source);
    const parsed = parseBundle(
      serializeBundle(await exportBundle(source, ctxAt(T0 + DAY))),
    );

    const { db: target } = await openTestDb('dev-b');
    await createTask(target, ctxAt(), { title: '本机旧任务' });
    await importBundle(target, parsed, 'replace');

    const tasks = await target.read((tx) =>
      tx.all<{ title: string }>('SELECT title FROM task ORDER BY created_at'),
    );
    expect(tasks.map((task) => task.title)).toEqual(['提交周报']);
  });

  it('replace mode clears task_step rows too', async () => {
    const { db: source } = await openTestDb('dev-a');
    await createTask(source, ctxAt(), {
      title: '新任务',
      steps: [{ title: '源步骤' }],
    });
    const parsed = parseBundle(
      serializeBundle(await exportBundle(source, ctxAt(T0 + DAY))),
    );

    const { db: target } = await openTestDb('dev-b');
    await createTask(target, ctxAt(), {
      title: '本机旧任务',
      steps: [{ title: '旧步骤' }],
    });

    await importBundle(target, parsed, 'replace');

    const steps = await target.read((tx) =>
      tx.all<{ title: string }>(
        'SELECT title FROM task_step ORDER BY sort_order ASC, rowid ASC',
      ),
    );
    expect(steps.map((step) => step.title)).toEqual(['源步骤']);

    const orphans = await target.read((tx) =>
      tx.get<{ n: number }>(
        `SELECT COUNT(*) AS n
         FROM task_step s
         LEFT JOIN task t ON t.id = s.task_id
         WHERE t.id IS NULL`,
      ),
    );
    expect(orphans?.n).toBe(0);
  });

  it('carries v20 focus overtime and breaks across devices', async () => {
    const { db: source } = await openTestDb('dev-a');
    const startedAt = T0;
    const endedAt = T0 + 30 * 60_000;
    const breakStart = T0 + 31 * 60_000;
    const breakEnd = T0 + 37 * 60_000;

    await recordFocusSession(source, ctxAt(T0), {
      taskId: null,
      taskTitle: '深度工作',
      tags: ['工作'],
      mode: 'countdown',
      plannedMs: 25 * 60_000,
      startedAt,
      endedAt,
      segments: [{ start: startedAt, end: endedAt }],
      suggestedBreakMs: 6 * 60_000,
    });
    await recordFocusBreak(source, ctxAt(breakStart), {
      taskId: null,
      taskTitle: '深度工作',
      suggestedMs: 6 * 60_000,
      plannedMs: 6 * 60_000,
      startedAt: breakStart,
      endedAt: breakEnd,
      segments: [{ start: breakStart, end: breakEnd }],
    });

    const bundle = await exportBundle(source, ctxAt(T0 + DAY));
    expect(bundle.schemaVersion).toBe(SCHEMA_VERSION);
    expect(bundle.data.focusBreak).toHaveLength(1);

    const { db: target } = await openTestDb('dev-b');
    const summary = await importBundle(
      target,
      parseBundle(serializeBundle(bundle)),
    );
    expect(summary.entitiesUpdated).toBe(2);

    const session = await target.read((tx) =>
      tx.get<{ overtime_ms: number; suggested_break_ms: number }>(
        'SELECT overtime_ms, suggested_break_ms FROM focus_session',
      ),
    );
    expect(session).toMatchObject({
      overtime_ms: 5 * 60_000,
      suggested_break_ms: 6 * 60_000,
    });

    const rest = await target.read((tx) =>
      tx.get<{ actual_ms: number; completed: number }>(
        'SELECT actual_ms, completed FROM focus_break',
      ),
    );
    expect(rest).toMatchObject({ actual_ms: 6 * 60_000, completed: 1 });
  });

  it('carries standalone tag definitions and colors', async () => {
    const { db: source } = await openTestDb('dev-a');
    await createTaskTag(source, '想法', 'purple');

    const bundle = await exportBundle(source, ctxAt(T0));
    expect(bundle.data.taskTag).toEqual([
      expect.objectContaining({ name: '想法', color: 'purple' }),
    ]);

    const { db: target } = await openTestDb('dev-b');
    await importBundle(target, parseBundle(serializeBundle(bundle)));

    const tags = await listTaskTags(target);
    expect(tags).toEqual([
      expect.objectContaining({ name: '想法', color: 'purple', count: 0 }),
    ]);
  });

  it('rejects unsupported formats and schema versions', () => {
    expect(() => parseBundle('{"format":"other"}')).toThrow(
      'IMPORT_FORMAT_INVALID',
    );
    expect(() =>
      parseBundle(
        JSON.stringify({
          format: 'listdungeon.export',
          schemaVersion: 99,
          data: {},
        }),
      ),
    ).toThrow('IMPORT_SCHEMA_UNSUPPORTED:99');
  });
});
