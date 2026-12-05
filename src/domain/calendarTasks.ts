import {
  DAY_MS,
  localDate,
  localDateToEpochInZone,
  shiftLocalDate,
} from './time';
import { occursOn } from './repeat';

export type CalendarDateMode = 'completed' | 'due';

/** 日历只需要这几个字段，任务行与 TaskRow 都能直接传入。 */
export interface CalendarTaskLike {
  status?: string;
  start_at?: number | null;
  due_at?: number | null;
  repeat_rule?: string;
  completed_at?: number | null;
  updated_at?: number | null;
}

/**
 * 日历基准日：
 * - 已完成：完成日（缺失时退回最后写入时间）
 * - 未完成：截止日 ?? 开始日
 */
export function calendarStamp(
  task: CalendarTaskLike,
  mode: CalendarDateMode,
  tz: string,
): number | null {
  if (mode === 'completed') {
    return task.completed_at ?? task.updated_at ?? null;
  }
  return task.due_at ?? task.start_at ?? null;
}

/** 未完成、有重复规则、且有基准日的任务才参与日历投影。 */
export function isRecurringCalendarTask(task: CalendarTaskLike): boolean {
  if (task.status === 'done') return false;
  const rule = task.repeat_rule ?? 'none';
  if (!rule || rule === 'none' || rule === 'custom') return false;
  return (task.due_at ?? task.start_at ?? null) !== null;
}

/**
 * 某天是否是该重复任务的一个期次（基准日当天不算，避免和实体行重复）。
 * 截止日相对开始日的偏移会随期次平移，所以先反推“期次开始日”再判断规则。
 */
export function occurrenceMatchesCalendarDate(
  task: CalendarTaskLike,
  date: string,
  tz: string,
): boolean {
  const base = task.due_at ?? task.start_at ?? null;
  if (base === null) return false;
  if (localDate(base, tz) === date) return false;

  const anchor = task.start_at ?? task.due_at ?? base;
  const offsetDays =
    task.start_at !== null &&
    task.start_at !== undefined &&
    task.due_at !== null &&
    task.due_at !== undefined
      ? Math.round(
          (localDateToEpochInZone(localDate(task.due_at, tz), tz, 12) -
            localDateToEpochInZone(localDate(task.start_at, tz), tz, 12)) /
            DAY_MS,
        )
      : 0;
  const startDate = shiftLocalDate(date, -offsetDays);
  return occursOn(
    task.repeat_rule ?? 'none',
    anchor,
    localDateToEpochInZone(startDate, tz, 12),
    tz,
  );
}
