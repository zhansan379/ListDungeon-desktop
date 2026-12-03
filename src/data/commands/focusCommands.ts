import {
  FOCUS_MIN_RECORD_MS,
  focusXpForDuration,
  workOvertimeMs,
  type FocusMode,
  type FocusSegment,
} from '../../domain/focus';
import { localDate } from '../../domain/time';
import type { AppDatabase } from '../sqlite/appDatabase';
import type { RawSql } from '../driver';
import type { ActionEventRow, FocusBreakRow, FocusSessionRow } from '../rows';
import {
  enqueue,
  insertEvent,
  nextSeq,
  totalXP,
  type CommandContext,
} from './common';
import { applyEventToDailyStats } from '../services/statsService';

export interface RecordFocusInput {
  taskId: string | null;
  taskTitle: string;
  tags: string[];
  mode: FocusMode;
  plannedMs: number;
  startedAt: number;
  endedAt: number;
  segments: FocusSegment[];
  /** 结束时按实际专注时长给出的休息建议 */
  suggestedBreakMs?: number;
}

export interface FocusRecordResult {
  recorded: boolean;
  sessionId: string | null;
  durationMs: number;
  xp: number;
}

async function focusXpEarnedOn(tx: RawSql, localDate: string): Promise<number> {
  const row = await tx.get<{ total: number | null }>(
    `SELECT COALESCE(SUM(xp), 0) AS total FROM action_event
     WHERE type = 'focus_completed' AND local_date = ?`,
    [localDate],
  );
  return Number(row?.total ?? 0);
}

/**
 * 记录一轮专注：写入 focus_session 与实际专注片段，
 * 并按分钟折算一次 focus_completed 事件（不 reward 任务，任务完成仍走原命令）。
 */
export async function recordFocusSession(
  db: AppDatabase,
  ctx: CommandContext,
  input: RecordFocusInput,
): Promise<FocusRecordResult> {
  const segments = input.segments
    .map((segment) => ({
      start: Math.max(0, Math.floor(segment.start)),
      end: Math.max(0, Math.floor(segment.end)),
    }))
    .filter((segment) => segment.end > segment.start);

  const durationMs = segments.reduce(
    (sum, segment) => sum + (segment.end - segment.start),
    0,
  );

  if (durationMs < FOCUS_MIN_RECORD_MS) {
    return { recorded: false, sessionId: null, durationMs, xp: 0 };
  }

  return db.write(async (tx) => {
    const beforeXP = await totalXP(tx);
    const eventDate = localDate(ctx.now, ctx.tz);
    const earnedToday = await focusXpEarnedOn(tx, eventDate);
    const xp = focusXpForDuration(durationMs, earnedToday);

    const sessionId = ctx.newId(ctx.now);
    const overtimeMs = workOvertimeMs(durationMs, input.mode, input.plannedMs);
    const row: FocusSessionRow = {
      id: sessionId,
      task_id: input.taskId,
      task_title: input.taskTitle,
      tags: JSON.stringify(input.tags ?? []),
      mode: input.mode,
      planned_ms: Math.max(0, Math.round(input.plannedMs)),
      started_at: Math.floor(input.startedAt),
      ended_at: Math.floor(input.endedAt),
      duration_ms: Math.floor(durationMs),
      segments: JSON.stringify(segments),
      local_date: localDate(input.startedAt, ctx.tz),
      tz: ctx.tz,
      completed:
        input.mode === 'countdown' &&
        input.plannedMs > 0 &&
        durationMs >= input.plannedMs
          ? 1
          : 0,
      overtime_ms: Math.floor(overtimeMs),
      suggested_break_ms: Math.max(0, Math.round(input.suggestedBreakMs ?? 0)),
      created_at: ctx.now,
      updated_at: ctx.now,
      updated_by: ctx.deviceId,
      deleted_at: null,
      rev: 1,
    };

    await tx.exec(
      `INSERT INTO focus_session (
         id, task_id, task_title, tags, mode, planned_ms, started_at, ended_at,
         duration_ms, segments, local_date, tz, completed, overtime_ms,
         suggested_break_ms, created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)`,
      [
        row.id,
        row.task_id,
        row.task_title,
        row.tags,
        row.mode,
        row.planned_ms,
        row.started_at,
        row.ended_at,
        row.duration_ms,
        row.segments,
        row.local_date,
        row.tz,
        row.completed,
        row.overtime_ms,
        row.suggested_break_ms,
        row.created_at,
        row.updated_at,
        row.updated_by,
      ],
    );

    const eventId = ctx.newId(ctx.now);
    const seq = await nextSeq(tx, ctx.deviceId);
    const event: ActionEventRow = {
      event_id: eventId,
      type: 'focus_completed',
      source_type: 'focus',
      source_id: sessionId,
      deck_id: null,
      dedupe_key: `focus:${sessionId}`,
      xp,
      occurred_at: ctx.now,
      local_date: eventDate,
      tz: ctx.tz,
      reverses_event_id: null,
      algo_version: null,
      app_version: ctx.appVersion,
      device_id: ctx.deviceId,
      seq,
      payload: JSON.stringify({
        sessionId,
        taskId: input.taskId,
        mode: input.mode,
        durationMs: Math.floor(durationMs),
        overtimeMs: Math.floor(overtimeMs),
        suggestedBreakMs: Math.max(0, Math.round(input.suggestedBreakMs ?? 0)),
      }),
      synced_at: null,
    };
    await insertEvent(tx, event);

    await enqueue(tx, 'event', eventId, ctx.now);
    await enqueue(tx, 'entity', `focusSession:${sessionId}`, ctx.now);
    await applyEventToDailyStats(
      tx,
      {
        type: event.type,
        xp: event.xp,
        localDate: event.local_date,
        reversesEventId: null,
      },
      beforeXP,
    );

    return {
      recorded: true,
      sessionId,
      durationMs: Math.floor(durationMs),
      xp,
    };
  });
}

export interface RecordBreakInput {
  taskId: string | null;
  taskTitle: string;
  suggestedMs: number;
  plannedMs: number;
  startedAt: number;
  endedAt: number;
  segments: FocusSegment[];
}

export interface BreakRecordResult {
  recorded: boolean;
  breakId: string | null;
  durationMs: number;
}

const BREAK_MIN_RECORD_MS = 30 * 1000;

/** 记录休息：不产生事件/XP，只用于成长页「休息」统计 */
export async function recordFocusBreak(
  db: AppDatabase,
  ctx: CommandContext,
  input: RecordBreakInput,
): Promise<BreakRecordResult> {
  const segments = input.segments
    .map((segment) => ({
      start: Math.max(0, Math.floor(segment.start)),
      end: Math.max(0, Math.floor(segment.end)),
    }))
    .filter((segment) => segment.end > segment.start);
  const durationMs = segments.reduce(
    (sum, segment) => sum + (segment.end - segment.start),
    0,
  );
  if (durationMs < BREAK_MIN_RECORD_MS) {
    return { recorded: false, breakId: null, durationMs };
  }

  return db.write(async (tx) => {
    const id = ctx.newId(ctx.now);
    const row: FocusBreakRow = {
      id,
      task_id: input.taskId,
      task_title: input.taskTitle,
      suggested_ms: Math.max(0, Math.round(input.suggestedMs)),
      planned_ms: Math.max(0, Math.round(input.plannedMs)),
      actual_ms: Math.floor(durationMs),
      started_at: Math.floor(input.startedAt),
      ended_at: Math.floor(input.endedAt),
      local_date: localDate(input.startedAt, ctx.tz),
      tz: ctx.tz,
      completed: durationMs >= input.plannedMs ? 1 : 0,
      created_at: ctx.now,
      updated_at: ctx.now,
      updated_by: ctx.deviceId,
      deleted_at: null,
      rev: 1,
    };

    await tx.exec(
      `INSERT INTO focus_break (
         id, task_id, task_title, suggested_ms, planned_ms, actual_ms,
         started_at, ended_at, local_date, tz, completed,
         created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)`,
      [
        row.id,
        row.task_id,
        row.task_title,
        row.suggested_ms,
        row.planned_ms,
        row.actual_ms,
        row.started_at,
        row.ended_at,
        row.local_date,
        row.tz,
        row.completed,
        row.created_at,
        row.updated_at,
        row.updated_by,
      ],
    );
    await enqueue(tx, 'entity', `focusBreak:${id}`, ctx.now);

    return { recorded: true, breakId: id, durationMs: row.actual_ms };
  });
}
