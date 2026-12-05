import { localDate, localDateToEpochInZone } from './time';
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

function isRepeatRule(rule: string | undefined | null): boolean {
  return Boolean(rule) && rule !== 'none' && rule !== 'custom';
}

export interface CalendarRange {
  start: string;
  end: string;
}

export type CalendarSpan = 'start' | 'middle' | 'end';

/**
 * 单次任务（非重复）同时有开始日和截止日时，日历里画成跨日期色块。
 * 同一天开始和结束仍按普通任务显示。已完成任务按完成日归档，不参与区间。
 */
export function calendarRangeOf(
  task: CalendarTaskLike,
  tz: string,
): CalendarRange | null {
  if (task.status === 'done') return null;
  if (isRepeatRule(task.repeat_rule)) return null;
  if (task.start_at === null || task.start_at === undefined) return null;
  if (task.due_at === null || task.due_at === undefined) return null;
  const start = localDate(task.start_at, tz);
  const end = localDate(task.due_at, tz);
  if (end <= start) return null;
  return { start, end };
}

/** 某天在区间里的位置：起点 / 中间 / 终点；不在区间内返回 null。 */
export function calendarSpanOn(
  task: CalendarTaskLike,
  date: string,
  tz: string,
): CalendarSpan | null {
  const range = calendarRangeOf(task, tz);
  if (!range || date < range.start || date > range.end) return null;
  if (date === range.start) return 'start';
  if (date === range.end) return 'end';
  return 'middle';
}

/** QuestArchive 的调用别名：某天是否在区间内。 */
export function isRangeCalendarTask(
  task: CalendarTaskLike,
  tz: string,
): boolean {
  return calendarRangeOf(task, tz) !== null;
}

export function rangeTaskMatchesDate(
  task: CalendarTaskLike,
  date: string,
  tz: string,
): boolean {
  return calendarSpanOn(task, date, tz) !== null;
}

/**
 * 日历基准日：
 * - 已完成：完成日（缺失时退回最后写入时间）
 * - 重复任务：本期开始日（截止日是整条重复的结束日，不参与落格）
 * - 一次性任务：截止日 ?? 开始日
 */
export function calendarStamp(
  task: CalendarTaskLike,
  mode: CalendarDateMode,
): number | null {
  if (mode === 'completed') {
    return task.completed_at ?? task.updated_at ?? null;
  }
  if (isRepeatRule(task.repeat_rule)) {
    return task.start_at ?? task.due_at ?? null;
  }
  // 单次任务有开始+截止时按区间起点锚定，日历里会展开成跨日期色块。
  if (
    task.start_at !== null &&
    task.start_at !== undefined &&
    task.due_at !== null &&
    task.due_at !== undefined
  ) {
    return task.start_at;
  }
  return task.due_at ?? task.start_at ?? null;
}

/** 未完成、有重复规则、且有开始日（旧数据退回截止日）的任务才参与投影。 */
export function isRecurringCalendarTask(task: CalendarTaskLike): boolean {
  if (task.status === 'done') return false;
  if (!isRepeatRule(task.repeat_rule)) return false;
  return (task.start_at ?? task.due_at ?? null) !== null;
}

/**
 * 某天是否是该重复任务的一个期次（开始日当天不算，避免和实体行重复）。
 * 截止日是整条重复的结束日：超过它就不再投影；只有截止日的旧数据同样在这一天结束。
 */
export function occurrenceMatchesCalendarDate(
  task: CalendarTaskLike,
  date: string,
  tz: string,
): boolean {
  const start = task.start_at ?? task.due_at ?? null;
  if (start === null) return false;
  if (localDate(start, tz) === date) return false;

  const due = task.due_at;
  if (due !== null && due !== undefined && date > localDate(due, tz)) {
    return false;
  }

  return occursOn(
    task.repeat_rule ?? 'none',
    start,
    localDateToEpochInZone(date, tz, 12),
    tz,
  );
}
