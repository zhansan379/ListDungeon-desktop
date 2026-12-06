import { SCHEMA_VERSION } from '../sqlite/migrate';
import type { AppDatabase } from '../sqlite/appDatabase';
import type { RawSql } from '../driver';
import type {
  ActionEventRow,
  CardRow,
  DeckGroupRow,
  DeckRow,
  FocusBreakRow,
  FocusSessionRow,
  MemoryStateRow,
  NoteGroupRow,
  NoteRow,
  ReviewRow,
  TaskCompletionRow,
  TaskRow,
  TaskStepRow,
  TaskTagRow,
} from '../rows';
import { rebuildDailyStats } from '../services/statsService';
import { insertEvent, type CommandContext } from '../commands/common';
import { REVIEW_INSERT_SQL, reviewInsertParams } from '../commands/reviewSql';
import { ensureTagRows, markTagDeleted } from '../services/tagService';
import { parseTaskTags } from '../../domain/taskMeta';

export interface ExportBundle {
  format: 'listdungeon.export';
  schemaVersion: number;
  exportedAt: number;
  appVersion: string;
  deviceId: string;
  data: {
    task: TaskRow[];
    taskCompletion: TaskCompletionRow[];
    taskStep: TaskStepRow[];
    taskTag: TaskTagRow[];
    deckGroup: DeckGroupRow[];
    deck: DeckRow[];
    card: CardRow[];
    memoryState: MemoryStateRow[];
    review: ReviewRow[];
    actionEvent: ActionEventRow[];
    focusSession: FocusSessionRow[];
    focusBreak: FocusBreakRow[];
    noteGroup?: NoteGroupRow[];
    note?: NoteRow[];
    /** 增量同步里被删除的标签名；全量快照不需要带 */
    deletedTaskTag?: string[];
  };
}

export interface ImportSummary {
  eventsAdded: number;
  reviewsAdded: number;
  completionsAdded: number;
  entitiesUpdated: number;
  skipped: number;
}

export async function exportBundle(
  db: AppDatabase,
  ctx: CommandContext,
  options: { includeDeletedTags?: boolean } = {},
): Promise<ExportBundle> {
  return db.read(async (tx) => {
    const deleted = await tx.get<{ value: string }>(
      'SELECT value FROM meta WHERE key = ?',
      ['sync_deleted_tags'],
    );
    let deletedTaskTag: string[] = [];
    if (deleted) {
      try {
        const parsed = JSON.parse(deleted.value) as unknown;
        if (Array.isArray(parsed)) {
          deletedTaskTag = parsed.filter(
            (item): item is string => typeof item === 'string',
          );
        }
      } catch {
        deletedTaskTag = [];
      }
    }

    return {
      format: 'listdungeon.export' as const,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: ctx.now,
      appVersion: ctx.appVersion,
      deviceId: ctx.deviceId,
      data: {
        task: await tx.all<TaskRow>(
          'SELECT * FROM task ORDER BY created_at ASC',
        ),
        taskCompletion: await tx.all<TaskCompletionRow>(
          'SELECT * FROM task_completion ORDER BY completed_at ASC',
        ),
        taskStep: await tx.all<TaskStepRow>(
          'SELECT * FROM task_step ORDER BY task_id ASC, sort_order ASC',
        ),
        taskTag: await tx.all<TaskTagRow>(
          'SELECT * FROM task_tag ORDER BY name ASC',
        ),
        deckGroup: await tx.all<DeckGroupRow>(
          'SELECT * FROM deck_group ORDER BY created_at ASC',
        ),
        deck: await tx.all<DeckRow>(
          'SELECT * FROM deck ORDER BY created_at ASC',
        ),
        card: await tx.all<CardRow>(
          'SELECT * FROM card ORDER BY created_at ASC',
        ),
        memoryState: await tx.all<MemoryStateRow>(
          'SELECT * FROM memory_state ORDER BY card_id ASC',
        ),
        review: await tx.all<ReviewRow>(
          'SELECT * FROM review ORDER BY reviewed_at ASC, id ASC',
        ),
        actionEvent: await tx.all<ActionEventRow>(
          'SELECT * FROM action_event ORDER BY occurred_at ASC, event_id ASC',
        ),
        focusSession: await tx.all<FocusSessionRow>(
          'SELECT * FROM focus_session ORDER BY started_at ASC',
        ),
        focusBreak: await tx.all<FocusBreakRow>(
          'SELECT * FROM focus_break ORDER BY started_at ASC',
        ),
        noteGroup: await tx.all<NoteGroupRow>(
          'SELECT * FROM note_group ORDER BY sort_order ASC',
        ),
        note: await tx.all<NoteRow>(
          'SELECT * FROM note ORDER BY created_at ASC',
        ),
        deletedTaskTag: options.includeDeletedTags ? deletedTaskTag : [],
      },
    };
  });
}

export function serializeBundle(bundle: ExportBundle): string {
  return JSON.stringify(bundle);
}

export function parseBundle(json: string): ExportBundle {
  const parsed = JSON.parse(json) as Partial<ExportBundle>;
  if (parsed.format !== 'listdungeon.export') {
    throw new Error('IMPORT_FORMAT_INVALID');
  }
  if (
    typeof parsed.schemaVersion !== 'number' ||
    parsed.schemaVersion > SCHEMA_VERSION
  ) {
    throw new Error(
      `IMPORT_SCHEMA_UNSUPPORTED:${String(parsed.schemaVersion)}`,
    );
  }
  if (!parsed.data || typeof parsed.data !== 'object') {
    throw new Error('IMPORT_DATA_MISSING');
  }

  const keys: Array<keyof ExportBundle['data']> = [
    'task',
    'taskCompletion',
    'taskStep',
    'taskTag',
    'deckGroup',
    'deck',
    'card',
    'memoryState',
    'review',
    'actionEvent',
    'focusSession',
    'focusBreak',
    'noteGroup',
    'note',
  ];
  for (const key of keys) {
    const value = parsed.data[key];
    if (value !== undefined && !Array.isArray(value)) {
      throw new Error(`IMPORT_DATA_INVALID:${key}`);
    }
  }

  return parsed as ExportBundle;
}

interface VersionedRow {
  id: string;
  updated_at: number;
  updated_by: string;
}

async function localWins(
  tx: RawSql,
  table: 'task' | 'task_step' | 'deck_group' | 'deck' | 'card',
  row: VersionedRow,
): Promise<boolean> {
  const local = await tx.get<{ updated_at: number; updated_by: string }>(
    `SELECT updated_at, updated_by FROM ${table} WHERE id = ?`,
    [row.id],
  );
  if (!local) return false;
  if (row.updated_at > local.updated_at) return false;
  if (row.updated_at < local.updated_at) return true;
  return String(row.updated_by) <= String(local.updated_by);
}

async function insertOrCount(
  tx: RawSql,
  table: 'action_event' | 'review',
  keyColumn: 'event_id' | 'id',
  key: string,
  sql: string,
  params: readonly unknown[],
): Promise<boolean> {
  const existing = await tx.get<Record<string, unknown>>(
    `SELECT 1 AS found FROM ${table} WHERE ${keyColumn} = ? LIMIT 1`,
    [key],
  );
  if (existing) return false;
  await tx.exec(sql, params);
  return true;
}

interface ImmutableImportResult {
  added: number;
  skipped: number;
}

async function importEvents(
  tx: RawSql,
  events: ActionEventRow[],
): Promise<ImmutableImportResult> {
  let added = 0;
  let skipped = 0;

  for (const event of events) {
    const existing = await tx.get<{ found: number }>(
      'SELECT 1 AS found FROM action_event WHERE event_id = ? LIMIT 1',
      [event.event_id],
    );
    if (existing) {
      skipped += 1;
      continue;
    }
    await insertEvent(tx, event);
    added += 1;
  }

  return { added, skipped };
}

async function importReviews(
  tx: RawSql,
  reviews: ReviewRow[],
): Promise<ImmutableImportResult> {
  let added = 0;
  let skipped = 0;

  for (const review of reviews) {
    const inserted = await insertOrCount(
      tx,
      'review',
      'id',
      review.id,
      REVIEW_INSERT_SQL,
      reviewInsertParams(review),
    );
    if (inserted) added += 1;
    else skipped += 1;
  }

  return { added, skipped };
}

async function importCompletions(
  tx: RawSql,
  completions: TaskCompletionRow[],
): Promise<ImmutableImportResult> {
  let added = 0;
  let skipped = 0;

  for (const completion of completions) {
    const existing = await tx.get<{ id: string }>(
      'SELECT id FROM task_completion WHERE id = ?',
      [completion.id],
    );
    if (existing) {
      skipped += 1;
      continue;
    }

    try {
      await tx.exec(
        `INSERT INTO task_completion (
           id, task_id, occurrence_id, completed_at, reversed_at,
           reward_event_id, reverse_event_id, spawned_task_id
         ) VALUES (?,?,?,?,?,?,?,?)`,
        [
          completion.id,
          completion.task_id,
          completion.occurrence_id,
          completion.completed_at,
          completion.reversed_at,
          completion.reward_event_id,
          completion.reverse_event_id,
          completion.spawned_task_id ?? null,
        ],
      );
      added += 1;
    } catch {
      // 与本地活跃完成实例冲突时跳过，由服务端后续裁决
      skipped += 1;
    }
  }

  return { added, skipped };
}

async function importFocusSessions(
  tx: RawSql,
  sessions: FocusSessionRow[],
): Promise<ImmutableImportResult> {
  let added = 0;
  let skipped = 0;

  for (const session of sessions) {
    const existing = await tx.get<{ id: string }>(
      'SELECT id FROM focus_session WHERE id = ?',
      [session.id],
    );
    if (existing) {
      skipped += 1;
      continue;
    }
    await tx.exec(
      `INSERT INTO focus_session (
         id, task_id, task_title, tags, mode, planned_ms, started_at, ended_at,
         duration_ms, segments, local_date, tz, completed, overtime_ms,
         suggested_break_ms, created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        session.id,
        session.task_id,
        session.task_title,
        session.tags ?? '[]',
        session.mode,
        session.planned_ms,
        session.started_at,
        session.ended_at,
        session.duration_ms,
        session.segments ?? '[]',
        session.local_date,
        session.tz,
        session.completed,
        session.overtime_ms ?? 0,
        session.suggested_break_ms ?? 0,
        session.created_at,
        session.updated_at,
        session.updated_by,
        session.deleted_at,
        session.rev,
      ],
    );
    added += 1;
  }

  return { added, skipped };
}

async function importFocusBreaks(
  tx: RawSql,
  breaks: FocusBreakRow[],
): Promise<ImmutableImportResult> {
  let added = 0;
  let skipped = 0;

  for (const item of breaks) {
    const existing = await tx.get<{ id: string }>(
      'SELECT id FROM focus_break WHERE id = ?',
      [item.id],
    );
    if (existing) {
      skipped += 1;
      continue;
    }
    await tx.exec(
      `INSERT INTO focus_break (
         id, task_id, task_title, suggested_ms, planned_ms, actual_ms,
         started_at, ended_at, local_date, tz, completed,
         created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        item.id,
        item.task_id,
        item.task_title,
        item.suggested_ms,
        item.planned_ms,
        item.actual_ms,
        item.started_at,
        item.ended_at,
        item.local_date,
        item.tz,
        item.completed,
        item.created_at,
        item.updated_at,
        item.updated_by,
        item.deleted_at,
        item.rev,
      ],
    );
    added += 1;
  }

  return { added, skipped };
}

async function importEntities(
  tx: RawSql,
  data: ExportBundle['data'],
): Promise<number> {
  let updated = 0;

  for (const tag of data.taskTag ?? []) {
    const name = String(tag.name ?? '').trim();
    if (!name) continue;
    await tx.exec(
      `INSERT OR REPLACE INTO task_tag (name, color, created_at, updated_at)
       VALUES (?,?,?,?)`,
      [
        name,
        tag.color ?? '',
        tag.created_at ?? Date.now(),
        tag.updated_at ?? Date.now(),
      ],
    );
  }

  const importedTags = new Set<string>();

  for (const group of data.noteGroup ?? []) {
    if (!group?.id) continue;
    const local = await tx.get<{ updated_at: number }>(
      'SELECT updated_at FROM note_group WHERE id = ?',
      [group.id],
    );
    if (local && local.updated_at >= group.updated_at) continue;
    await tx.exec(
      `INSERT OR REPLACE INTO note_group
         (id, name, sort_order, created_at, updated_at, deleted_at)
       VALUES (?,?,?,?,?,?)`,
      [
        group.id,
        String(group.name ?? ''),
        Number(group.sort_order ?? 0),
        Number(group.created_at ?? Date.now()),
        Number(group.updated_at ?? Date.now()),
        group.deleted_at ?? null,
      ],
    );
    updated += 1;
  }

  for (const note of data.note ?? []) {
    if (!note?.id) continue;
    const local = await tx.get<{
      updated_at: number;
      sync_at: number | null;
    }>('SELECT updated_at, sync_at FROM note WHERE id = ?', [note.id]);
    // sync_at 覆盖「拖动排序/画布位置」这类不推进 updated_at 的修改；
    // 旧版本导出的包没有 sync_at 时退回 updated_at。
    const remoteStamp = Number(note.sync_at ?? note.updated_at ?? 0);
    const localStamp = Math.max(
      Number(local?.updated_at ?? 0),
      Number(local?.sync_at ?? 0),
    );
    if (local && localStamp >= remoteStamp) continue;
    await tx.exec(
      `INSERT OR REPLACE INTO note
         (id, group_id, content, color, sort_order, pos_x, pos_y, z_index,
          created_at, updated_at, deleted_at, sync_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        note.id,
        note.group_id ?? null,
        String(note.content ?? ''),
        String(note.color ?? 'yellow'),
        Number(note.sort_order ?? 0),
        note.pos_x ?? null,
        note.pos_y ?? null,
        Number(note.z_index ?? 0),
        Number(note.created_at ?? Date.now()),
        Number(note.updated_at ?? Date.now()),
        note.deleted_at ?? null,
        Number(note.sync_at ?? note.updated_at ?? Date.now()),
      ],
    );
    updated += 1;
  }

  for (const task of data.task ?? []) {
    for (const tag of parseTaskTags(task.tags)) importedTags.add(tag);
    if (await localWins(tx, 'task', task)) continue;
    await tx.exec(
      `INSERT OR REPLACE INTO task (
         id, title, note, difficulty, tags, quadrant, color, start_at, due_at,
         remind_at, repeat_rule, status, sort_order, created_at, updated_at,
         updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        task.id,
        task.title,
        task.note,
        task.difficulty,
        task.tags ?? '[]',
        task.quadrant ?? null,
        task.color ?? '',
        task.start_at ?? null,
        task.due_at,
        task.remind_at ?? null,
        task.repeat_rule ?? 'none',
        task.status,
        task.sort_order,
        task.created_at,
        task.updated_at,
        task.updated_by,
        task.deleted_at,
        task.rev,
      ],
    );
    updated += 1;
  }

  await ensureTagRows(tx, [...importedTags], Date.now());

  for (const step of data.taskStep ?? []) {
    if (await localWins(tx, 'task_step', step)) continue;
    await tx.exec(
      `INSERT OR REPLACE INTO task_step (
         id, task_id, title, done, sort_order,
         created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        step.id,
        step.task_id,
        step.title,
        step.done,
        step.sort_order,
        step.created_at,
        step.updated_at,
        step.updated_by,
        step.deleted_at,
        step.rev,
      ],
    );
    updated += 1;
  }

  for (const group of data.deckGroup ?? []) {
    if (await localWins(tx, 'deck_group', group)) continue;
    await tx.exec(
      `INSERT OR REPLACE INTO deck_group (
         id, name, sort_order, created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?)`,
      [
        group.id,
        group.name,
        group.sort_order,
        group.created_at,
        group.updated_at,
        group.updated_by,
        group.deleted_at,
        group.rev,
      ],
    );
    updated += 1;
  }

  for (const deck of data.deck ?? []) {
    if (await localWins(tx, 'deck', deck)) continue;
    await tx.exec(
      `INSERT OR REPLACE INTO deck (
         id, name, parent_id, group_id, builtin_id, builtin_version,
         sort_order, created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        deck.id,
        deck.name,
        deck.parent_id,
        deck.group_id ?? null,
        deck.builtin_id ?? null,
        deck.builtin_version ?? 0,
        deck.sort_order,
        deck.created_at,
        deck.updated_at,
        deck.updated_by,
        deck.deleted_at,
        deck.rev,
      ],
    );
    updated += 1;
  }

  for (const card of data.card ?? []) {
    if (await localWins(tx, 'card', card)) continue;
    await tx.exec(
      `INSERT OR REPLACE INTO card (
         id, deck_id, chapter_id, front, back, source, sort_order,
         created_at, updated_at, updated_by, deleted_at, rev, is_favorite,
         favorite_order
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        card.id,
        card.deck_id,
        card.chapter_id ?? null,
        card.front,
        card.back,
        card.source,
        card.sort_order ?? 0,
        card.created_at,
        card.updated_at,
        card.updated_by,
        card.deleted_at,
        card.rev,
        card.is_favorite ?? 0,
        card.favorite_order ?? 0,
      ],
    );
    updated += 1;
  }

  return updated;
}

async function importMemoryStates(
  tx: RawSql,
  states: MemoryStateRow[],
): Promise<void> {
  for (const state of states) {
    const local = await tx.get<{ updated_at: number }>(
      'SELECT updated_at FROM memory_state WHERE card_id = ?',
      [state.card_id],
    );
    if (local && local.updated_at >= state.updated_at) continue;

    await tx.exec(
      `INSERT OR REPLACE INTO memory_state (
         card_id, last_interval_days, due_at, schedule_id,
         last_rating, review_count, stability, difficulty, retrievability,
         updated_at, first_reviewed_at, first_review_local_date, in_study_pool,
         study_added_local_date, fsrs_state, fsrs_lapses, fsrs_last_review
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        state.card_id,
        state.last_interval_days,
        state.due_at,
        state.schedule_id,
        state.last_rating,
        state.review_count,
        state.stability,
        state.difficulty,
        state.retrievability,
        state.updated_at,
        state.first_reviewed_at ?? null,
        state.first_review_local_date ?? null,
        state.in_study_pool ?? 1,
        state.study_added_local_date ?? null,
        state.fsrs_state ?? null,
        state.fsrs_lapses ?? null,
        state.fsrs_last_review ?? null,
      ],
    );
  }
}

/**
 * 合并导入：
 * - 事件与复习记录按主键求并集（不可变）
 * - 任务/牌组/卡片按 updated_at + updated_by 做 LWW
 * - 完成后由复习记录重算记忆状态，由事件重算每日统计
 */
export async function importBundle(
  db: AppDatabase,
  bundle: ExportBundle,
  mode: 'merge' | 'replace' = 'merge',
): Promise<ImportSummary> {
  if (bundle.format !== 'listdungeon.export') {
    throw new Error('IMPORT_FORMAT_INVALID');
  }
  if (bundle.schemaVersion > SCHEMA_VERSION) {
    throw new Error(`IMPORT_SCHEMA_UNSUPPORTED:${bundle.schemaVersion}`);
  }

  return db.write(async (tx) => {
    if (mode === 'replace') {
      await tx.exec('DELETE FROM action_event');
      await tx.exec('DELETE FROM review');
      await tx.exec('DELETE FROM memory_state');
      await tx.exec('DELETE FROM task_completion');
      await tx.exec('DELETE FROM task_step');
      await tx.exec('DELETE FROM card');
      await tx.exec('DELETE FROM deck');
      await tx.exec('DELETE FROM deck_group');
      await tx.exec('DELETE FROM task');
      await tx.exec('DELETE FROM task_tag');
      await tx.exec('DELETE FROM focus_session');
      await tx.exec('DELETE FROM focus_break');
      await tx.exec('DELETE FROM note');
      await tx.exec('DELETE FROM note_group');
      await tx.exec('DELETE FROM outbox');
      await tx.exec('DELETE FROM daily_stat');
    }

    const events = await importEvents(tx, bundle.data.actionEvent ?? []);
    const reviews = await importReviews(tx, bundle.data.review ?? []);
    await tx.exec(
      `UPDATE action_event
       SET deck_id = (
         SELECT c.deck_id
         FROM review r JOIN card c ON c.id = r.card_id
         WHERE r.id = action_event.source_id
       )
       WHERE source_type = 'review' AND deck_id IS NULL`,
    );
    const completions = await importCompletions(
      tx,
      bundle.data.taskCompletion ?? [],
    );
    const focus = await importFocusSessions(tx, bundle.data.focusSession ?? []);
    const focusBreaks = await importFocusBreaks(
      tx,
      bundle.data.focusBreak ?? [],
    );
    const entitiesUpdated = await importEntities(tx, bundle.data);
    await importMemoryStates(tx, bundle.data.memoryState ?? []);

    for (const name of bundle.data.deletedTaskTag ?? []) {
      const value = String(name ?? '').trim();
      if (!value) continue;
      await tx.exec('DELETE FROM task_tag WHERE name = ?', [value]);
      await markTagDeleted(tx, value);
    }

    await rebuildMemoryStates(tx);
    await rebuildDailyStats(tx);

    return {
      eventsAdded: events.added,
      reviewsAdded: reviews.added,
      completionsAdded: completions.added,
      entitiesUpdated: entitiesUpdated + focus.added + focusBreaks.added,
      skipped:
        events.skipped +
        reviews.skipped +
        completions.skipped +
        focus.skipped +
        focusBreaks.skipped,
    };
  });
}

/** 由复习记录重建每张卡的物化记忆状态。 */
export async function rebuildMemoryStates(tx: RawSql): Promise<void> {
  const reviews = await tx.all<ReviewRow>(
    'SELECT * FROM review ORDER BY card_id ASC, reviewed_at ASC, id ASC',
  );

  const last = new Map<string, ReviewRow>();
  const first = new Map<string, ReviewRow>();
  const counts = new Map<string, number>();
  const lapses = new Map<string, number>();

  for (const review of reviews) {
    if (!first.has(review.card_id)) first.set(review.card_id, review);
    last.set(review.card_id, review);
    counts.set(review.card_id, (counts.get(review.card_id) ?? 0) + 1);
    if (review.rating === 'again') {
      lapses.set(review.card_id, (lapses.get(review.card_id) ?? 0) + 1);
    }
  }

  for (const [cardId, review] of last) {
    const firstReview = first.get(cardId) ?? review;
    // 旧复习记录没有 stability/difficulty 时，用当时排定的间隔近似。
    const stability =
      review.stability_after ??
      Math.max(review.scheduled_interval_days ?? 0, 1);
    const difficulty = review.difficulty_after ?? 5;
    const fsrsState = review.rating === 'again' ? 3 : 2;
    await tx.exec(
      `INSERT INTO memory_state (
         card_id, last_interval_days, due_at, schedule_id,
         last_rating, review_count, stability, difficulty, retrievability,
         updated_at, first_reviewed_at, first_review_local_date, in_study_pool,
         fsrs_state, fsrs_lapses, fsrs_last_review
       ) VALUES (?,?,?,?,?,?,?,?,NULL,?,?,?,1,?,?,?)
       ON CONFLICT(card_id) DO UPDATE SET
         last_interval_days = excluded.last_interval_days,
         due_at = excluded.due_at,
         schedule_id = excluded.schedule_id,
         last_rating = excluded.last_rating,
         review_count = excluded.review_count,
         stability = excluded.stability,
         difficulty = excluded.difficulty,
         fsrs_state = excluded.fsrs_state,
         fsrs_lapses = excluded.fsrs_lapses,
         fsrs_last_review = excluded.fsrs_last_review,
         updated_at = excluded.updated_at,
         first_reviewed_at = excluded.first_reviewed_at,
         first_review_local_date = excluded.first_review_local_date,
         in_study_pool = memory_state.in_study_pool`,
      [
        cardId,
        review.scheduled_interval_days ?? 0,
        review.next_due_at,
        review.next_schedule_id ?? review.schedule_id,
        review.rating,
        counts.get(cardId) ?? 0,
        stability,
        difficulty,
        review.reviewed_at,
        firstReview.reviewed_at,
        firstReview.local_date || null,
        fsrsState,
        lapses.get(cardId) ?? 0,
        review.reviewed_at,
      ],
    );
  }
}
