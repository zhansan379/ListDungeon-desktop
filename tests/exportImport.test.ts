import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  getMemoryState,
  markCardKnown,
  recordReview,
  toggleCardFavorite,
} from '../src/data/commands/skillCommands';
import {
  completeTask,
  createTask,
  undoTaskComplete,
} from '../src/data/commands/taskCommands';
import {
  recordFocusBreak,
  recordFocusSession,
} from '../src/data/commands/focusCommands';
import { readTodaySummary } from '../src/data/services/statsService';
import {
  createTaskTag,
  deleteTaskTag,
  listTaskTags,
  setTaskTagColor,
} from '../src/data/services/tagService';
import {
  readSettings,
  writeSettings,
} from '../src/data/services/settingsService';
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

  it('fills missing tables with empty arrays so callers can read length', () => {
    const parsed = parseBundle(
      JSON.stringify({
        format: 'listdungeon.export',
        schemaVersion: SCHEMA_VERSION,
        data: {},
      }),
    );
    expect(parsed.data.task).toEqual([]);
    expect(parsed.data.card).toEqual([]);
    expect(parsed.data.note).toEqual([]);
  });

  it('rescues event seq conflicts when restoring a backup after clearing data', async () => {
    const { db: source } = await openTestDb('dev-test');
    const oldTask = await createTask(source, ctxAt(), { title: '旧任务' });
    await completeTask(source, ctxAt(T0 + 1_000), { taskId: oldTask.id });
    const parsed = parseBundle(
      serializeBundle(await exportBundle(source, ctxAt(T0 + 2_000))),
    );

    // 清空数据后设备号保留，新事件又从 seq=1 开始
    const { db: target } = await openTestDb('dev-test');
    const newTask = await createTask(target, ctxAt(T0 + 10_000), {
      title: '新任务',
    });
    await completeTask(target, ctxAt(T0 + 11_000), { taskId: newTask.id });

    const summary = await importBundle(target, parsed);
    expect(summary.eventsAdded).toBe(1);

    const counts = await target.read(async (tx) => ({
      total: await tx.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM action_event',
      ),
      duplicates: await tx.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM (
           SELECT device_id, seq FROM action_event
           GROUP BY device_id, seq HAVING COUNT(*) > 1
         )`,
      ),
    }));
    expect(counts.total?.n).toBe(2);
    expect(counts.duplicates?.n).toBe(0);
  });

  it('keeps markCardKnown and FSRS learning state instead of rebuilding them', async () => {
    const { db: source } = await openTestDb('dev-a');
    const deck = await createDeck(source, ctxAt(), { name: '调度' });
    const knownCard = await createCard(source, ctxAt(), {
      deckId: deck.id,
      front: '熟识卡',
      back: 'b',
    });
    const learningCard = await createCard(source, ctxAt(), {
      deckId: deck.id,
      front: '学习卡',
      back: 'b',
    });
    await recordReview(source, ctxAt(T0 + 1_000), {
      cardId: knownCard.id,
      rating: 'good',
    });
    const knownAt = T0 + 2 * DAY;
    const known = await markCardKnown(source, ctxAt(knownAt), knownCard.id);
    await recordReview(source, ctxAt(T0 + 3_000), {
      cardId: learningCard.id,
      rating: 'hard',
    });

    const parsed = parseBundle(
      serializeBundle(await exportBundle(source, ctxAt(T0 + 3 * DAY))),
    );
    const { db: target } = await openTestDb('dev-b');
    await importBundle(target, parsed);

    const knownState = await getMemoryState(target, knownCard.id);
    const learningState = await getMemoryState(target, learningCard.id);
    expect(knownState?.due_at).toBe(known.dueAt);
    expect(knownState?.last_interval_days).toBe(180);
    expect(learningState?.fsrs_state).toBe(1);
  });

  it('propagates a reversed completion to a device that already has it active', async () => {
    const { db: source } = await openTestDb('dev-a');
    const task = await createTask(source, ctxAt(), { title: '撤销' });
    await completeTask(source, ctxAt(T0 + 1_000), { taskId: task.id });
    const first = parseBundle(
      serializeBundle(await exportBundle(source, ctxAt(T0 + 2_000))),
    );

    const { db: target } = await openTestDb('dev-b');
    await importBundle(target, first);

    await undoTaskComplete(source, ctxAt(T0 + 3_000), { taskId: task.id });
    const second = parseBundle(
      serializeBundle(await exportBundle(source, ctxAt(T0 + 4_000))),
    );
    await importBundle(target, second);

    const completion = await target.read((tx) =>
      tx.get<{ reversed_at: number | null; reverse_event_id: string | null }>(
        'SELECT reversed_at, reverse_event_id FROM task_completion',
      ),
    );
    expect(completion?.reversed_at).not.toBeNull();
    expect(completion?.reverse_event_id).toBeTruthy();
  });

  it('keeps newer local tag colors and does not resurrect deleted tags', async () => {
    const { db: source } = await openTestDb('dev-a');
    await createTaskTag(source, '共享标签', 'blue');
    await createTaskTag(source, '已删标签', 'purple');
    const parsed = parseBundle(
      serializeBundle(await exportBundle(source, ctxAt(T0 + 1_000))),
    );

    const { db: target } = await openTestDb('dev-b');
    await createTaskTag(target, '共享标签', 'blue');
    await setTaskTagColor(target, '共享标签', 'purple');
    await deleteTaskTag(target, '已删标签');

    await importBundle(target, parsed);

    const tags = await target.read((tx) =>
      tx.all<{ name: string; color: string }>(
        'SELECT name, color FROM task_tag ORDER BY name',
      ),
    );
    expect(tags).toEqual([{ name: '共享标签', color: 'purple' }]);
  });

  it('carries learning settings only in file backups', async () => {
    const { db: source } = await openTestDb('dev-a');
    await writeSettings(source, {
      new_card_daily_limit: 20,
      review_limit_auto: false,
      review_daily_limit: 40,
      target_retention: 0.95,
    });

    const withSettings = await exportBundle(source, ctxAt(T0), {
      includeSettings: true,
    });
    expect(withSettings.settings).toMatchObject({
      dailyNewLimit: 20,
      reviewDailyLimit: 40,
      reviewLimitAuto: false,
      targetRetention: 0.95,
    });

    const withoutSettings = await exportBundle(source, ctxAt(T0));
    expect(withoutSettings.settings).toBeUndefined();

    const { db: target } = await openTestDb('dev-b');
    await importBundle(
      target,
      parseBundle(serializeBundle(withSettings)),
      'merge',
      { applySettings: true },
    );
    await expect(readSettings(target)).resolves.toMatchObject({
      dailyNewLimit: 20,
      reviewDailyLimit: 40,
      reviewLimitAuto: false,
      targetRetention: 0.95,
    });
  });
});
