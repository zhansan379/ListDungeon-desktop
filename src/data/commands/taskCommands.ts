import { levelFromTotalXP } from '../../domain/level';
import { nextOccurrence } from '../../domain/repeat';
import { parseTaskTags, serializeTaskTags } from '../../domain/taskMeta';
import { isQuadrant, type Quadrant } from '../../domain/quadrant';
import { isTaskStarted } from '../../domain/taskSchedule';
import {
  isTaskColor,
  randomTaskColor,
  TASK_COLOR_IDS,
  taskColorOf,
} from '../../domain/taskColor';
import { localDate } from '../../domain/time';
import type { Difficulty, LevelInfo } from '../../domain/types';
import { xpForTask } from '../../domain/xp';
import type { AppDatabase } from '../sqlite/appDatabase';
import type { RawSql } from '../driver';
import type {
  ActionEventRow,
  TaskCompletionRow,
  TaskRow,
  TaskStepRow,
} from '../rows';
import {
  enqueue,
  insertEvent,
  nextSeq,
  totalXP,
  type CommandContext,
} from './common';
import { applyEventToDailyStats } from '../services/statsService';
import { ensureTagRows } from '../services/tagService';

const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard'];

/** 新任务优先选当前用得最少的颜色，数量相同时随机，尽量让相邻任务颜色不同。 */
async function pickTaskColor(tx: RawSql): Promise<string> {
  const rows = await tx.all<{ color: string; n: number }>(
    `SELECT color, COUNT(*) AS n FROM task
     WHERE deleted_at IS NULL GROUP BY color`,
  );
  const counts = new Map<string, number>();
  for (const id of TASK_COLOR_IDS) counts.set(id, 0);
  for (const row of rows) {
    if (isTaskColor(row.color)) counts.set(row.color, Number(row.n) || 0);
  }
  let min = Number.POSITIVE_INFINITY;
  let candidates: string[] = [];
  for (const [id, count] of counts) {
    if (count < min) {
      min = count;
      candidates = [id];
    } else if (count === min) {
      candidates.push(id);
    }
  }
  if (candidates.length === 0) return randomTaskColor();
  return candidates[Math.floor(Math.random() * candidates.length)] ?? 'c1';
}

function asDifficulty(value: string): Difficulty {
  if ((DIFFICULTIES as readonly string[]).includes(value)) {
    return value as Difficulty;
  }
  return 'normal';
}

export interface CreateTaskInput {
  title: string;
  note?: string | null;
  difficulty?: Difficulty;
  tags?: string[];
  /** 四象限；不传或 null 表示未分类 */
  quadrant?: Quadrant | null;
  /** 任务色；不传时创建时随机分配 */
  color?: string;
  startAt?: number | null;
  dueAt?: number | null;
  remindAt?: number | null;
  repeatRule?: string;
  steps?: TaskStepInput[];
}

export interface TaskStepInput {
  id?: string;
  title: string;
  done?: boolean;
}

async function insertTaskRow(tx: RawSql, row: TaskRow): Promise<void> {
  await tx.exec(
    `INSERT INTO task (
       id, title, note, difficulty, tags, quadrant, color, start_at, due_at,
       remind_at, repeat_rule, status, sort_order, created_at, updated_at,
       updated_by, deleted_at, rev
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      row.id,
      row.title,
      row.note,
      row.difficulty,
      row.tags,
      row.quadrant,
      row.color,
      row.start_at,
      row.due_at,
      row.remind_at,
      row.repeat_rule,
      row.status,
      row.sort_order,
      row.created_at,
      row.updated_at,
      row.updated_by,
      row.deleted_at,
      row.rev,
    ],
  );
}

async function insertTaskStep(
  tx: RawSql,
  ctx: CommandContext,
  taskId: string,
  title: string,
  done: boolean,
  sortOrder: number,
): Promise<string> {
  const id = ctx.newId(ctx.now);
  await tx.exec(
    `INSERT INTO task_step (
       id, task_id, title, done, sort_order,
       created_at, updated_at, updated_by, deleted_at, rev
     ) VALUES (?,?,?,?,?,?,?,?,NULL,1)`,
    [
      id,
      taskId,
      title,
      done ? 1 : 0,
      sortOrder,
      ctx.now,
      ctx.now,
      ctx.deviceId,
    ],
  );
  await enqueue(tx, 'entity', `taskStep:${id}`, ctx.now);
  return id;
}

async function syncTaskSteps(
  tx: RawSql,
  ctx: CommandContext,
  taskId: string,
  steps: TaskStepInput[],
): Promise<void> {
  const existing = await tx.all<TaskStepRow>(
    'SELECT * FROM task_step WHERE task_id = ? AND deleted_at IS NULL',
    [taskId],
  );
  const existingById = new Map(existing.map((step) => [step.id, step]));
  const incomingIds = new Set(
    steps.map((step) => step.id).filter((id): id is string => Boolean(id)),
  );

  for (const old of existing) {
    if (incomingIds.has(old.id)) continue;
    await tx.exec(
      `UPDATE task_step
       SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [ctx.now, ctx.now, ctx.deviceId, old.id],
    );
    await enqueue(tx, 'entity', `taskStep:${old.id}`, ctx.now);
  }

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step) continue;
    const title = step.title.trim();
    if (!title) continue;
    const done = step.done ? 1 : 0;

    if (step.id && existingById.has(step.id)) {
      await tx.exec(
        `UPDATE task_step
         SET title = ?, done = ?, sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ?`,
        [title, done, index, ctx.now, ctx.deviceId, step.id],
      );
      await enqueue(tx, 'entity', `taskStep:${step.id}`, ctx.now);
    } else {
      await insertTaskStep(tx, ctx, taskId, title, done === 1, index);
    }
  }
}

async function spawnNextTask(
  tx: RawSql,
  ctx: CommandContext,
  task: TaskRow,
): Promise<string | null> {
  // 重复规则以开始日期为锚点；旧数据没有开始日期时退回截止日。
  const startAt = task.start_at;
  const dueAt = task.due_at;
  const nextStartAt = nextOccurrence(
    task.repeat_rule,
    startAt ?? dueAt ?? ctx.now,
    ctx.now,
    ctx.tz,
  );
  if (nextStartAt === null) return null;

  // 截止日表示整条重复的结束日（含当天）：超过它就不再生成下一期；
  // 只有截止日的旧数据同样把这一天当作结束。
  if (
    dueAt !== null &&
    localDate(nextStartAt, ctx.tz) > localDate(dueAt, ctx.tz)
  ) {
    return null;
  }

  // 结束日不随期次平移；旧数据（没有开始日）继续沿用原来的行为。
  const nextDueAt = startAt === null ? nextStartAt : dueAt;

  // 提醒跟着开始日平移（旧数据退回截止日）。
  const remindAnchor = startAt ?? dueAt;
  const remindOffset =
    task.remind_at !== null && remindAnchor !== null
      ? task.remind_at - remindAnchor
      : null;

  const row: TaskRow = {
    ...task,
    id: ctx.newId(ctx.now),
    status: 'open',
    color: taskColorOf(task.color, task.id),
    start_at: nextStartAt,
    due_at: nextDueAt,
    remind_at: remindOffset !== null ? nextStartAt + remindOffset : null,
    created_at: ctx.now,
    updated_at: ctx.now,
    updated_by: ctx.deviceId,
    deleted_at: null,
    rev: 1,
  };
  const id = row.id;
  await insertTaskRow(tx, row);
  await ensureTagRows(tx, parseTaskTags(row.tags), ctx.now);

  const steps = await tx.all<TaskStepRow>(
    `SELECT * FROM task_step
     WHERE task_id = ? AND deleted_at IS NULL
     ORDER BY sort_order ASC, created_at ASC`,
    [task.id],
  );
  for (const step of steps) {
    await insertTaskStep(tx, ctx, id, step.title, false, step.sort_order);
  }

  await enqueue(tx, 'entity', `task:${id}`, ctx.now);
  return id;
}

export async function createTask(
  db: AppDatabase,
  ctx: CommandContext,
  input: CreateTaskInput,
): Promise<TaskRow> {
  const title = input.title.trim();
  if (!title) throw new Error('TASK_TITLE_REQUIRED');

  const row: TaskRow = {
    id: ctx.newId(ctx.now),
    title,
    note: input.note ?? null,
    difficulty: input.difficulty ?? 'normal',
    tags: serializeTaskTags(input.tags ?? []),
    quadrant: input.quadrant ?? null,
    color: isTaskColor(input.color) ? input.color : '',
    start_at: input.startAt ?? null,
    due_at: input.dueAt ?? null,
    remind_at: input.remindAt ?? null,
    repeat_rule: input.repeatRule ?? 'none',
    status: 'open',
    sort_order: 0,
    created_at: ctx.now,
    updated_at: ctx.now,
    updated_by: ctx.deviceId,
    deleted_at: null,
    rev: 1,
  };

  await db.write(async (tx) => {
    if (!isTaskColor(row.color)) row.color = await pickTaskColor(tx);
    await insertTaskRow(tx, row);
    await ensureTagRows(tx, input.tags ?? [], ctx.now);
    const steps = input.steps ?? [];
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index];
      if (!step) continue;
      const stepTitle = step.title.trim();
      if (!stepTitle) continue;
      await insertTaskStep(
        tx,
        ctx,
        row.id,
        stepTitle,
        Boolean(step.done),
        index,
      );
    }
    await enqueue(tx, 'entity', `task:${row.id}`, ctx.now);
  });

  return row;
}

export interface UpdateTaskInput {
  taskId: string;
  title: string;
  note?: string | null;
  difficulty?: Difficulty;
  tags?: string[];
  /** undefined = 保持原值，null = 清空为未分类 */
  quadrant?: Quadrant | null;
  startAt?: number | null;
  dueAt?: number | null;
  remindAt?: number | null;
  repeatRule?: string;
  steps?: TaskStepInput[];
}

export async function updateTask(
  db: AppDatabase,
  ctx: CommandContext,
  input: UpdateTaskInput,
): Promise<TaskRow> {
  const title = input.title.trim();
  if (!title) throw new Error('TASK_TITLE_REQUIRED');

  return db.write(async (tx) => {
    const task = await tx.get<TaskRow>(
      'SELECT * FROM task WHERE id = ? AND deleted_at IS NULL',
      [input.taskId],
    );
    if (!task) throw new Error('TASK_NOT_FOUND');

    const difficulty = input.difficulty ?? asDifficulty(task.difficulty);
    const tags =
      input.tags !== undefined ? serializeTaskTags(input.tags) : task.tags;
    const quadrant =
      input.quadrant !== undefined ? input.quadrant : task.quadrant;
    const note = input.note !== undefined ? input.note : task.note;
    const startAt = input.startAt !== undefined ? input.startAt : task.start_at;
    const dueAt = input.dueAt !== undefined ? input.dueAt : task.due_at;
    const remindAt =
      input.remindAt !== undefined ? input.remindAt : task.remind_at;
    const repeatRule = input.repeatRule ?? task.repeat_rule;

    await tx.exec(
      `UPDATE task
       SET title = ?, note = ?, difficulty = ?, tags = ?, quadrant = ?,
           start_at = ?, due_at = ?, remind_at = ?, repeat_rule = ?,
           updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [
        title,
        note,
        difficulty,
        tags,
        quadrant,
        startAt,
        dueAt,
        remindAt,
        repeatRule,
        ctx.now,
        ctx.deviceId,
        task.id,
      ],
    );

    if (input.tags !== undefined) {
      await ensureTagRows(tx, input.tags, ctx.now);
    }

    if (input.steps !== undefined) {
      await syncTaskSteps(tx, ctx, task.id, input.steps);
    }

    await enqueue(tx, 'entity', `task:${task.id}`, ctx.now);

    return {
      ...task,
      title,
      note,
      difficulty,
      tags,
      quadrant,
      start_at: startAt,
      due_at: dueAt,
      remind_at: remindAt,
      repeat_rule: repeatRule,
      updated_at: ctx.now,
      updated_by: ctx.deviceId,
      rev: task.rev + 1,
    };
  });
}

/** 只改象限，避免为了移动任务把标题、标签、子任务全量重传。 */
export async function setTaskQuadrant(
  db: AppDatabase,
  ctx: CommandContext,
  taskId: string,
  quadrant: Quadrant | null,
): Promise<void> {
  if (quadrant !== null && !isQuadrant(quadrant)) {
    throw new Error('QUADRANT_INVALID');
  }

  await db.write(async (tx) => {
    const task = await tx.get<{ id: string }>(
      'SELECT id FROM task WHERE id = ? AND deleted_at IS NULL',
      [taskId],
    );
    if (!task) throw new Error('TASK_NOT_FOUND');

    await tx.exec(
      `UPDATE task
       SET quadrant = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [quadrant, ctx.now, ctx.deviceId, taskId],
    );
    await enqueue(tx, 'entity', `task:${taskId}`, ctx.now);
  });
}

/** 批量把未分类任务移入某个象限，单事务完成。 */
export async function setTasksQuadrant(
  db: AppDatabase,
  ctx: CommandContext,
  taskIds: readonly string[],
  quadrant: Quadrant | null,
): Promise<number> {
  if (quadrant !== null && !isQuadrant(quadrant)) {
    throw new Error('QUADRANT_INVALID');
  }

  const ids = [...new Set(taskIds)].filter(Boolean);
  if (ids.length === 0) return 0;

  return db.write(async (tx) => {
    let updated = 0;
    for (const taskId of ids) {
      await tx.exec(
        `UPDATE task
         SET quadrant = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ? AND deleted_at IS NULL`,
        [quadrant, ctx.now, ctx.deviceId, taskId],
      );
      await enqueue(tx, 'entity', `task:${taskId}`, ctx.now);
      updated += 1;
    }
    return updated;
  });
}

export interface CompleteTaskInput {
  taskId: string;
  /** 周期任务用 taskId:日期；一次性任务默认 taskId */
  occurrenceId?: string;
}

export interface TaskActionResult {
  status: 'completed' | 'already' | 'reversed' | 'noop' | 'not_due';
  xp: number;
  eventId: string | null;
  levelBefore: LevelInfo;
  levelAfter: LevelInfo;
}

export async function completeTask(
  db: AppDatabase,
  ctx: CommandContext,
  input: CompleteTaskInput,
): Promise<TaskActionResult> {
  return db.write(async (tx) => {
    const task = await tx.get<TaskRow>(
      'SELECT * FROM task WHERE id = ? AND deleted_at IS NULL',
      [input.taskId],
    );
    if (!task) throw new Error('TASK_NOT_FOUND');

    const isRepeating =
      task.repeat_rule !== 'none' && task.repeat_rule !== 'custom';
    const occurrenceId =
      input.occurrenceId ??
      (isRepeating ? `${task.id}:${localDate(ctx.now, ctx.tz)}` : task.id);

    const beforeXP = await totalXP(tx);
    const levelBefore = levelFromTotalXP(beforeXP);

    // 开始日表示「什么时候轮到你」；还没到开始日就打勾会生成未来实例反复刷经验，统一拦下。
    if (!isTaskStarted(task.start_at, ctx.now, ctx.tz)) {
      return {
        status: 'not_due' as const,
        xp: 0,
        eventId: null,
        levelBefore,
        levelAfter: levelBefore,
      };
    }

    const existing = await tx.get<TaskCompletionRow>(
      'SELECT * FROM task_completion WHERE occurrence_id = ? AND reversed_at IS NULL',
      [occurrenceId],
    );

    if (existing) {
      // 导入/旧版本操作可能留下「有未撤销完成记录但 status 仍是 open」的数据；
      // 这里补回 done，否则用户点完成只会得到 already，界面永远不变。
      if (task.status !== 'done') {
        await tx.exec(
          `UPDATE task
           SET status = 'done', updated_at = ?, updated_by = ?, rev = rev + 1
           WHERE id = ?`,
          [ctx.now, ctx.deviceId, task.id],
        );
        await enqueue(tx, 'entity', `task:${task.id}`, ctx.now);
      }
      return {
        status: 'already' as const,
        xp: 0,
        eventId: existing.reward_event_id,
        levelBefore,
        levelAfter: levelBefore,
      };
    }

    const previousCompletion = await tx.get<{ xp: number }>(
      `SELECT e.xp AS xp
       FROM task_completion tc
       JOIN action_event e ON e.event_id = tc.reward_event_id
       WHERE tc.occurrence_id = ?
       ORDER BY tc.completed_at ASC
       LIMIT 1`,
      [occurrenceId],
    );

    // 同一 occurrence 重新完成时沿用首次奖励，避免“改难度 → 撤销 → 重做”刷经验
    const xp = previousCompletion
      ? Number(previousCompletion.xp)
      : xpForTask(asDifficulty(task.difficulty));
    const eventId = ctx.newId(ctx.now);
    const completionId = ctx.newId(ctx.now);
    const seq = await nextSeq(tx, ctx.deviceId);

    const event: ActionEventRow = {
      event_id: eventId,
      type: 'task_completed',
      source_type: 'task',
      source_id: task.id,
      deck_id: null,
      dedupe_key: `task:${task.id}:${occurrenceId}`,
      xp,
      occurred_at: ctx.now,
      local_date: localDate(ctx.now, ctx.tz),
      tz: ctx.tz,
      reverses_event_id: null,
      algo_version: null,
      app_version: ctx.appVersion,
      device_id: ctx.deviceId,
      seq,
      payload: JSON.stringify({
        completionId,
        difficulty: task.difficulty,
        occurrenceId,
        previousStartAt: task.start_at,
        previousDueAt: task.due_at,
        previousRemindAt: task.remind_at,
        repeatRule: task.repeat_rule,
      }),
      synced_at: null,
    };

    await tx.exec(
      `INSERT INTO task_completion (
         id, task_id, occurrence_id, completed_at, reversed_at,
         reward_event_id, reverse_event_id
       ) VALUES (?,?,?,?,NULL,?,NULL)`,
      [completionId, task.id, occurrenceId, ctx.now, eventId],
    );
    await enqueue(tx, 'entity', `completion:${completionId}`, ctx.now);

    await insertEvent(tx, event);

    await tx.exec(
      `UPDATE task SET status = 'done', updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [ctx.now, ctx.deviceId, task.id],
    );

    if (isRepeating) {
      const spawnedTaskId = await spawnNextTask(tx, ctx, task);
      if (spawnedTaskId) {
        await tx.exec(
          'UPDATE task_completion SET spawned_task_id = ? WHERE id = ?',
          [spawnedTaskId, completionId],
        );
      }
    }

    await enqueue(tx, 'event', eventId, ctx.now);
    await enqueue(tx, 'entity', `task:${task.id}`, ctx.now);
    await applyEventToDailyStats(
      tx,
      {
        type: event.type,
        xp: event.xp,
        localDate: event.local_date,
        reversesEventId: event.reverses_event_id,
      },
      beforeXP,
    );

    return {
      status: 'completed' as const,
      xp,
      eventId,
      levelBefore,
      levelAfter: levelFromTotalXP(beforeXP + xp),
    };
  });
}

export interface UndoTaskInput {
  completionId?: string;
  occurrenceId?: string;
  /** 按任务撤销最近一次未回退的完成（周期任务的 occurrenceId 带日期，UI 用这个）。 */
  taskId?: string;
}

export async function undoTaskComplete(
  db: AppDatabase,
  ctx: CommandContext,
  input: UndoTaskInput,
): Promise<TaskActionResult> {
  return db.write(async (tx) => {
    let completion: TaskCompletionRow | undefined;

    if (input.completionId) {
      completion = await tx.get<TaskCompletionRow>(
        'SELECT * FROM task_completion WHERE id = ? AND reversed_at IS NULL',
        [input.completionId],
      );
    } else if (input.occurrenceId) {
      completion = await tx.get<TaskCompletionRow>(
        'SELECT * FROM task_completion WHERE occurrence_id = ? AND reversed_at IS NULL',
        [input.occurrenceId],
      );
    } else if (input.taskId) {
      completion = await tx.get<TaskCompletionRow>(
        `SELECT * FROM task_completion
         WHERE task_id = ? AND reversed_at IS NULL
         ORDER BY completed_at DESC, id DESC
         LIMIT 1`,
        [input.taskId],
      );
    } else {
      throw new Error('UNDO_TARGET_REQUIRED');
    }

    const beforeXP = await totalXP(tx);
    const levelBefore = levelFromTotalXP(beforeXP);

    if (!completion || !completion.reward_event_id) {
      return {
        status: 'noop' as const,
        xp: 0,
        eventId: null,
        levelBefore,
        levelAfter: levelBefore,
      };
    }

    const original = await tx.get<ActionEventRow>(
      'SELECT * FROM action_event WHERE event_id = ?',
      [completion.reward_event_id],
    );
    if (!original) throw new Error('REWARD_EVENT_NOT_FOUND');

    const eventId = ctx.newId(ctx.now);
    const seq = await nextSeq(tx, ctx.deviceId);
    const reversal: ActionEventRow = {
      event_id: eventId,
      type: 'task_reversed',
      source_type: 'task',
      source_id: original.source_id,
      deck_id: null,
      dedupe_key: `reversal:${original.event_id}`,
      xp: -original.xp,
      occurred_at: ctx.now,
      local_date: localDate(ctx.now, ctx.tz),
      tz: ctx.tz,
      reverses_event_id: original.event_id,
      algo_version: null,
      app_version: ctx.appVersion,
      device_id: ctx.deviceId,
      seq,
      payload: JSON.stringify({ completionId: completion.id }),
      synced_at: null,
    };

    await insertEvent(tx, reversal);

    await tx.exec(
      `UPDATE task_completion
       SET reversed_at = ?, reverse_event_id = ?
       WHERE id = ?`,
      [ctx.now, eventId, completion.id],
    );
    await enqueue(tx, 'entity', `completion:${completion.id}`, ctx.now);

    if (completion.spawned_task_id) {
      const spawnedSteps = await tx.all<{ id: string }>(
        'SELECT id FROM task_step WHERE task_id = ? AND deleted_at IS NULL',
        [completion.spawned_task_id],
      );
      await tx.exec(
        `UPDATE task
         SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ? AND deleted_at IS NULL`,
        [ctx.now, ctx.now, ctx.deviceId, completion.spawned_task_id],
      );
      for (const step of spawnedSteps) {
        await tx.exec(
          `UPDATE task_step
           SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
           WHERE id = ?`,
          [ctx.now, ctx.now, ctx.deviceId, step.id],
        );
        await enqueue(tx, 'entity', `taskStep:${step.id}`, ctx.now);
      }
      await enqueue(
        tx,
        'entity',
        `task:${completion.spawned_task_id}`,
        ctx.now,
      );
    }

    const currentTask = await tx.get<TaskRow>(
      'SELECT * FROM task WHERE id = ?',
      [completion.task_id],
    );

    await tx.exec(
      `UPDATE task
       SET status = 'open', due_at = ?, remind_at = ?,
           updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [
        currentTask?.due_at ?? null,
        currentTask?.remind_at ?? null,
        ctx.now,
        ctx.deviceId,
        completion.task_id,
      ],
    );

    await enqueue(tx, 'event', eventId, ctx.now);
    await enqueue(tx, 'entity', `task:${completion.task_id}`, ctx.now);
    await applyEventToDailyStats(
      tx,
      {
        type: reversal.type,
        xp: reversal.xp,
        localDate: reversal.local_date,
        reversesEventId: reversal.reverses_event_id,
      },
      beforeXP,
    );

    return {
      status: 'reversed' as const,
      xp: -original.xp,
      eventId,
      levelBefore,
      levelAfter: levelFromTotalXP(beforeXP - original.xp),
    };
  });
}

export async function deleteTask(
  db: AppDatabase,
  ctx: CommandContext,
  taskId: string,
): Promise<void> {
  await db.write(async (tx) => {
    const steps = await tx.all<{ id: string }>(
      'SELECT id FROM task_step WHERE task_id = ? AND deleted_at IS NULL',
      [taskId],
    );

    await tx.exec(
      `UPDATE task
       SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ? AND deleted_at IS NULL`,
      [ctx.now, ctx.now, ctx.deviceId, taskId],
    );

    for (const step of steps) {
      await tx.exec(
        `UPDATE task_step
         SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ?`,
        [ctx.now, ctx.now, ctx.deviceId, step.id],
      );
      await enqueue(tx, 'entity', `taskStep:${step.id}`, ctx.now);
    }

    await enqueue(tx, 'entity', `task:${taskId}`, ctx.now);
  });
}

/** 按给定顺序重排未完成任务（拖拽排序）。 */
export async function reorderTasks(
  db: AppDatabase,
  ctx: CommandContext,
  orderedIds: string[],
): Promise<void> {
  if (orderedIds.length === 0) return;

  await db.write(async (tx) => {
    for (let position = 0; position < orderedIds.length; position += 1) {
      const taskId = orderedIds[position];
      if (!taskId) continue;
      await tx.exec(
        `UPDATE task
         SET sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ? AND status = 'open' AND deleted_at IS NULL`,
        [position, ctx.now, ctx.deviceId, taskId],
      );
      await enqueue(tx, 'entity', `task:${taskId}`, ctx.now);
    }
  });
}

/** 切换步骤完成状态，步骤不单独发 XP。 */
export async function toggleTaskStep(
  db: AppDatabase,
  ctx: CommandContext,
  stepId: string,
): Promise<number> {
  return db.write(async (tx) => {
    const step = await tx.get<TaskStepRow>(
      'SELECT * FROM task_step WHERE id = ? AND deleted_at IS NULL',
      [stepId],
    );
    if (!step) throw new Error('TASK_STEP_NOT_FOUND');

    const next = step.done ? 0 : 1;
    await tx.exec(
      `UPDATE task_step
       SET done = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [next, ctx.now, ctx.deviceId, stepId],
    );
    await enqueue(tx, 'entity', `taskStep:${stepId}`, ctx.now);
    return next;
  });
}
