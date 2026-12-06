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
import {
  ensureTagRows,
  markTagDeleted,
  readDeletedTaskTags,
} from '../services/tagService';
import {
  readSettingsTx,
  writeSettingsTx,
  type AppSettings,
  type SettingKey,
  type SettingValue,
} from '../services/settingsService';
import { parseTaskTags } from '../../domain/taskMeta';

export interface ExportBundle {
  format: 'listdungeon.export';
  schemaVersion: number;
  exportedAt: number;
  appVersion: string;
  deviceId: string;
  /** 仅文件备份携带：学习计划设置；云同步按设备保留，不随包覆盖 */
  settings?: AppSettings;
  /** 仅文件备份携带：界面偏好（主题/语言/功能开关等），由平台层写入 */
  prefs?: Record<string, string>;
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
  options: {
    includeDeletedTags?: boolean;
    /** 文件备份才带上学习计划；云同步保持设备间独立 */
    includeSettings?: boolean;
  } = {},
): Promise<ExportBundle> {
  return db.read(async (tx) => {
    const deletedTaskTag = options.includeDeletedTags
      ? [...(await readDeletedTaskTags(tx))]
      : [];

    return {
      format: 'listdungeon.export' as const,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: ctx.now,
      appVersion: ctx.appVersion,
      deviceId: ctx.deviceId,
      settings: options.includeSettings ? await readSettingsTx(tx) : undefined,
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
  const data = parsed.data as Record<string, unknown>;
  for (const key of keys) {
    const value = data[key];
    if (value === undefined) {
      // 旧备份可能没有后续版本新增的表；补空数组，避免调用方读 .length 崩溃
      data[key] = [];
      continue;
    }
    if (!Array.isArray(value)) {
      throw new Error(`IMPORT_DATA_INVALID:${key}`);
    }
  }
  if (
    data.deletedTaskTag !== undefined &&
    !Array.isArray(data.deletedTaskTag)
  ) {
    throw new Error('IMPORT_DATA_INVALID:deletedTaskTag');
  }
  if (
    parsed.settings !== undefined &&
    (typeof parsed.settings !== 'object' || parsed.settings === null)
  ) {
    throw new Error('IMPORT_DATA_INVALID:settings');
  }
  if (
    parsed.prefs !== undefined &&
    (typeof parsed.prefs !== 'object' ||
      parsed.prefs === null ||
      Array.isArray(parsed.prefs))
  ) {
    throw new Error('IMPORT_DATA_INVALID:prefs');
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
  const seqCursors = new Map<string, number>();

  /**
   * 事件在同一设备内要求 (device_id, seq) 唯一，但设备号会跨「清空数据」
   * 保留，清空后新事件又会从 seq=1 开始。恢复旧备份时必须给冲突的
   * 历史事件重新编号，否则整次导入会被唯一索引回滚。
   */
  const takeFreeSeq = async (deviceId: string): Promise<number> => {
    let cursor = seqCursors.get(deviceId);
    if (cursor === undefined) {
      const row = await tx.get<{ seq: number | null }>(
        'SELECT MAX(seq) AS seq FROM action_event WHERE device_id = ?',
        [deviceId],
      );
      cursor = Number(row?.seq ?? 0);
    }
    cursor += 1;
    seqCursors.set(deviceId, cursor);
    return cursor;
  };

  for (const event of events) {
    const existing = await tx.get<{ found: number }>(
      'SELECT 1 AS found FROM action_event WHERE event_id = ? LIMIT 1',
      [event.event_id],
    );
    if (existing) {
      skipped += 1;
      continue;
    }

    let seq = Number(event.seq);
    if (!Number.isFinite(seq)) seq = 0;
    const seqOwner = await tx.get<{ event_id: string }>(
      'SELECT event_id FROM action_event WHERE device_id = ? AND seq = ?',
      [event.device_id, seq],
    );
    if (seqOwner) seq = await takeFreeSeq(event.device_id);

    await insertEvent(tx, { ...event, seq });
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
    const existing = await tx.get<{
      id: string;
      reversed_at: number | null;
    }>('SELECT id, reversed_at FROM task_completion WHERE id = ?', [
      completion.id,
    ]);
    if (existing) {
      // 完成记录本身不可变，但「撤销」会补写 reversed_at；否则已同步过
      // 完成记录的设备会一直把它当成有效完成，撤销操作无法传播。
      if (existing.reversed_at === null && completion.reversed_at !== null) {
        await tx.exec(
          `UPDATE task_completion
           SET reversed_at = ?, reverse_event_id = ?
           WHERE id = ?`,
          [
            completion.reversed_at,
            completion.reverse_event_id ?? null,
            completion.id,
          ],
        );
      }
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
        session.task_id ?? null,
        session.task_title ?? '',
        session.tags ?? '[]',
        session.mode ?? 'countdown',
        Number(session.planned_ms ?? 0),
        Number(session.started_at ?? 0),
        Number(session.ended_at ?? 0),
        Number(session.duration_ms ?? 0),
        session.segments ?? '[]',
        session.local_date ?? '',
        session.tz ?? '',
        Number(session.completed ?? 0),
        Number(session.overtime_ms ?? 0),
        Number(session.suggested_break_ms ?? 0),
        Number(session.created_at ?? 0),
        Number(session.updated_at ?? 0),
        session.updated_by ?? '',
        session.deleted_at ?? null,
        Number(session.rev ?? 1),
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
        item.task_id ?? null,
        item.task_title ?? '',
        Number(item.suggested_ms ?? 0),
        Number(item.planned_ms ?? 0),
        Number(item.actual_ms ?? 0),
        Number(item.started_at ?? 0),
        Number(item.ended_at ?? 0),
        item.local_date ?? '',
        item.tz ?? '',
        Number(item.completed ?? 0),
        Number(item.created_at ?? 0),
        Number(item.updated_at ?? 0),
        item.updated_by ?? '',
        item.deleted_at ?? null,
        Number(item.rev ?? 1),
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
  const deletedTags = new Set(await readDeletedTaskTags(tx));

  for (const tag of data.taskTag ?? []) {
    const name = String(tag.name ?? '').trim();
    // 本地已经删掉的标签不要被旧备份复活
    if (!name || deletedTags.has(name)) continue;
    const local = await tx.get<{ updated_at: number }>(
      'SELECT updated_at FROM task_tag WHERE name = ?',
      [name],
    );
    const remoteUpdatedAt = Number(tag.updated_at ?? 0);
    // 标签颜色按 updated_at 走 LWW，避免旧备份把新颜色改回去
    if (local && remoteUpdatedAt <= local.updated_at) continue;
    if (local) {
      await tx.exec(
        `UPDATE task_tag SET color = ?, updated_at = ? WHERE name = ?`,
        [tag.color ?? '', remoteUpdatedAt, name],
      );
    } else {
      await tx.exec(
        `INSERT INTO task_tag (name, color, created_at, updated_at)
         VALUES (?,?,?,?)`,
        [
          name,
          tag.color ?? '',
          Number(tag.created_at ?? Date.now()),
          remoteUpdatedAt || Date.now(),
        ],
      );
    }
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
      width: number | null;
    }>('SELECT updated_at, sync_at, width FROM note WHERE id = ?', [note.id]);
    // sync_at 覆盖「拖动排序/画布位置」这类不推进 updated_at 的修改；
    // 旧版本导出的包没有 sync_at 时退回 updated_at。
    const remoteStamp = Number(note.sync_at ?? note.updated_at ?? 0);
    const localStamp = Math.max(
      Number(local?.updated_at ?? 0),
      Number(local?.sync_at ?? 0),
    );
    if (local && localStamp >= remoteStamp) continue;
    // 旧版本（含移动端 v27）没有 width 字段时保留本地宽度，避免同步后被重置。
    const width =
      note.width === undefined ? (local?.width ?? null) : note.width;
    await tx.exec(
      `INSERT OR REPLACE INTO note
         (id, group_id, content, color, sort_order, pos_x, pos_y, z_index,
          width, created_at, updated_at, deleted_at, sync_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        note.id,
        note.group_id ?? null,
        String(note.content ?? ''),
        String(note.color ?? 'yellow'),
        Number(note.sort_order ?? 0),
        note.pos_x ?? null,
        note.pos_y ?? null,
        Number(note.z_index ?? 0),
        width,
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

  // 只补登记没有墓碑的标签，避免任务上的历史标签把已删标签重新拉回来
  await ensureTagRows(
    tx,
    [...importedTags].filter((name) => !deletedTags.has(name)),
    Date.now(),
  );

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
 * - 记忆状态以导出包里的 memory_state 为准；只有「有复习但缺状态」的
 *   旧包才用复习记录补建，避免覆盖 markCardKnown / FSRS 学习状态
 * - 每日统计由事件重算
 */
export async function importBundle(
  db: AppDatabase,
  bundle: ExportBundle,
  mode: 'merge' | 'replace' = 'merge',
  options: { applySettings?: boolean } = {},
): Promise<ImportSummary> {
  if (bundle.format !== 'listdungeon.export') {
    throw new Error('IMPORT_FORMAT_INVALID');
  }
  if (bundle.schemaVersion > SCHEMA_VERSION) {
    throw new Error(`IMPORT_SCHEMA_UNSUPPORTED:${bundle.schemaVersion}`);
  }
  if (!bundle.data || typeof bundle.data !== 'object') {
    throw new Error('IMPORT_DATA_MISSING');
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
    // 必须在卡片/牌组导入之后补 deck_id，否则全新恢复时 JOIN 不到卡片
    await tx.exec(
      `UPDATE action_event
       SET deck_id = (
         SELECT c.deck_id
         FROM review r JOIN card c ON c.id = r.card_id
         WHERE r.id = action_event.source_id
       )
       WHERE source_type = 'review' AND deck_id IS NULL`,
    );
    await importMemoryStates(tx, bundle.data.memoryState ?? []);

    for (const name of bundle.data.deletedTaskTag ?? []) {
      const value = String(name ?? '').trim();
      if (!value) continue;
      await tx.exec('DELETE FROM task_tag WHERE name = ?', [value]);
      await markTagDeleted(tx, value);
    }

    if (options.applySettings && bundle.settings) {
      await applyImportedSettings(tx, bundle.settings);
    }

    await ensureMissingMemoryStates(tx);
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

async function applyImportedSettings(
  tx: RawSql,
  settings: AppSettings,
): Promise<void> {
  const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, Math.round(value)));

  const patch: Partial<Record<SettingKey, SettingValue>> = {};
  if (Number.isFinite(settings.dailyNewLimit)) {
    patch.new_card_daily_limit = clamp(settings.dailyNewLimit, 0, 100);
  }
  if (Number.isFinite(settings.reviewDailyLimit)) {
    patch.review_daily_limit = clamp(settings.reviewDailyLimit, 0, 1000);
  }
  if (typeof settings.reviewLimitAuto === 'boolean') {
    patch.review_limit_auto = settings.reviewLimitAuto;
  }
  if (Number.isFinite(settings.targetRetention)) {
    patch.target_retention = Math.min(
      0.99,
      Math.max(0.5, settings.targetRetention),
    );
  }
  await writeSettingsTx(tx, patch);
}

/**
 * 只为「有复习记录但完全没有 memory_state」的卡片补建状态。
 * 这是旧备份的兜底路径；正常导入以 memory_state 为准，避免把
 * markCardKnown、FSRS Learning 状态、手工移出学习池等覆盖掉。
 */
export async function ensureMissingMemoryStates(tx: RawSql): Promise<void> {
  const reviews = await tx.all<ReviewRow>(
    `SELECT r.* FROM review r
     JOIN card c ON c.id = r.card_id
     WHERE NOT EXISTS (
       SELECT 1 FROM memory_state m WHERE m.card_id = r.card_id
     )
     ORDER BY r.card_id ASC, r.reviewed_at ASC, r.id ASC`,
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
       ON CONFLICT(card_id) DO NOTHING`,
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
