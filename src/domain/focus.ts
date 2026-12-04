import { t } from '@/i18n';
import { localHour, shiftLocalDate } from './time';
import { weekdayIndex } from './activityCalendar';

export type FocusMode = 'countdown' | 'stopwatch';

export type FocusPhase = 'work' | 'break';

export type FocusPeriod = 'day' | 'week' | 'month' | 'custom';

export interface FocusSegment {
  start: number;
  end: number;
}

/** 开始专注时可选择的任务 */
export interface FocusTaskOption {
  id: string;
  title: string;
  tags: string[];
}

/** 一轮专注内的一段任务归属；切换任务时追加 */
export interface FocusTaskSpan {
  /** 这一段开始的墙上时间 */
  at: number;
  taskId: string | null;
  taskTitle: string;
  tags: string[];
}

/** 一轮专注按任务切开后的一段，用于分别写入 focus_session */
export interface FocusTaskSlice {
  span: FocusTaskSpan;
  startedAt: number;
  endedAt: number;
  segments: FocusSegment[];
  durationMs: number;
  /** 分摊到这一段的心流（计划之外）时长 */
  overtimeMs: number;
  /** 写入 focus_session 的 planned_ms，保证 duration - planned = overtime */
  plannedMs: number;
}

/** 正在进行的专注；ActiveTimer 以 JSON 存在 meta 里，App 被杀后仍可恢复 */
export interface ActiveFocusTimer {
  id: string;
  /** work = 专注；break = 休息。休息不记录专注时长/XP */
  phase: FocusPhase;
  taskId: string | null;
  taskTitle: string;
  tags: string[];
  mode: FocusMode;
  /** 倒计时计划时长；正向计时为 0 */
  plannedMs: number;
  /** 第一次开始的墙上时间，用于会话日期与统计归组 */
  startedAt: number;
  /** 已经结束的专注片段；暂停和后台都不计入时长 */
  segments: FocusSegment[];
  /** 当前片段开始时间；null 表示暂停中 */
  segmentStart: number | null;
  /** 最后一次确认 App 仍在前台/运行的时间，App 被杀后按它收尾 */
  lastSeenAt?: number;
  /** 本轮内换过任务的记录；最后一项是当前任务。老数据没有时按 taskId/taskTitle 处理 */
  taskSpans?: FocusTaskSpan[];
  /** 休息是由哪一段专注换来的（仅 break 使用） */
  sourceFocusMs?: number;
}

/**
 * 专注 XP 规则：满 5 分钟起算，每 10 分钟 1 XP；
 * 单次最多 20 XP、每天最多 40 XP，避免用超长正向计时刷经验。
 */
export const FOCUS_XP_MIN_MS = 5 * 60 * 1000;
export const FOCUS_XP_UNIT_MS = 10 * 60 * 1000;
export const FOCUS_XP_SESSION_CAP = 20;
export const FOCUS_XP_DAILY_CAP = 40;

/** 少于 1 分钟的误触不写入历史 */
export const FOCUS_MIN_RECORD_MS = 60 * 1000;

/** 休息按实际专注的 1/5 计算，最短 5 分钟，最长 30 分钟 */
export const BREAK_RATIO = 5;
export const BREAK_MIN_MS = 5 * 60 * 1000;
export const BREAK_MAX_MS = 30 * 60 * 1000;
/** 单轮专注最多累计到 2 小时，避免忘记停止后记一整天 */
export const FOCUS_MAX_OVERTIME_MS = 120 * 60 * 1000;

export function suggestBreakMs(workMs: number): number {
  const raw = Math.round(Math.max(0, workMs) / BREAK_RATIO);
  return Math.min(BREAK_MAX_MS, Math.max(BREAK_MIN_MS, raw));
}

/** 倒计时计划时间之后继续工作的部分；正向计时没有 overtime */
export function workOvertimeMs(
  elapsedMs: number,
  mode: FocusMode,
  plannedMs: number,
): number {
  if (mode !== 'countdown' || plannedMs <= 0) return 0;
  return Math.max(0, elapsedMs - plannedMs);
}

export function isFlowState(timer: ActiveFocusTimer, now: number): boolean {
  if (timer.phase !== 'work' || timer.mode !== 'countdown') return false;
  return activeElapsedMs(timer, now) >= timer.plannedMs;
}

export function segmentDuration(segment: FocusSegment): number {
  return Math.max(0, segment.end - segment.start);
}

/** 把片段裁到指定总时长，用于「单轮最多 2 小时」的防呆 */
export function trimFocusSegments(
  segments: readonly FocusSegment[],
  maxMs: number,
): FocusSegment[] {
  const result: FocusSegment[] = [];
  let remaining = Math.max(0, maxMs);
  for (const segment of segments) {
    if (remaining <= 0) break;
    const length = segmentDuration(segment);
    if (length <= 0) continue;
    const take = Math.min(length, remaining);
    result.push({ start: segment.start, end: segment.start + take });
    remaining -= take;
  }
  return result;
}

export function activeElapsedMs(timer: ActiveFocusTimer, now: number): number {
  let total = 0;
  for (const segment of timer.segments) total += segmentDuration(segment);
  if (timer.segmentStart !== null) {
    total += Math.max(0, now - timer.segmentStart);
  }
  return total;
}

export function activeRemainingMs(
  timer: ActiveFocusTimer,
  now: number,
): number {
  if (timer.mode !== 'countdown' || timer.plannedMs <= 0) return 0;
  return Math.max(0, timer.plannedMs - activeElapsedMs(timer, now));
}

export function isTimerRunning(timer: ActiveFocusTimer | null): boolean {
  return timer !== null && timer.segmentStart !== null;
}

/** 关闭当前片段，得到最终片段列表与实际专注时长 */
export function closeTimer(
  timer: ActiveFocusTimer,
  endAt: number,
): { segments: FocusSegment[]; durationMs: number } {
  const segments = timer.segments.map((segment) => ({ ...segment }));
  if (timer.segmentStart !== null) {
    const end = Math.max(timer.segmentStart, endAt);
    segments.push({ start: timer.segmentStart, end });
  }
  const durationMs = segments.reduce(
    (sum, segment) => sum + segmentDuration(segment),
    0,
  );
  return { segments, durationMs };
}

/**
 * 把一轮专注按换任务的时间点切开：片段与每个任务的时间窗求交集，
 * 心流时长从最后一段往前分摊，避免整轮心流都算到第一个任务。
 */
export function splitTaskSpans(
  segments: readonly FocusSegment[],
  spans: readonly FocusTaskSpan[],
  endAt: number,
  overtimeMs = 0,
): FocusTaskSlice[] {
  const ordered = spans
    .filter((span) => span.at < endAt)
    .slice()
    .sort((a, b) => a.at - b.at);
  if (ordered.length === 0) return [];

  const slices: FocusTaskSlice[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const span = ordered[index];
    const startedAt = span.at;
    const endedAt = Math.min(ordered[index + 1]?.at ?? endAt, endAt);
    if (endedAt <= startedAt) continue;

    const own: FocusSegment[] = [];
    for (const segment of segments) {
      const start = Math.max(segment.start, startedAt);
      const end = Math.min(segment.end, endedAt);
      if (end > start) own.push({ start, end });
    }
    const durationMs = own.reduce(
      (sum, segment) => sum + segmentDuration(segment),
      0,
    );
    if (durationMs <= 0) continue;
    slices.push({
      span,
      startedAt,
      endedAt,
      segments: own,
      durationMs,
      overtimeMs: 0,
      plannedMs: durationMs,
    });
  }

  const total = slices.reduce((sum, slice) => sum + slice.durationMs, 0);
  let remaining = Math.max(0, Math.min(overtimeMs, total));
  for (let index = slices.length - 1; index >= 0 && remaining > 0; index -= 1) {
    const slice = slices[index];
    const take = Math.min(slice.durationMs, remaining);
    slice.overtimeMs = take;
    slice.plannedMs = Math.max(0, slice.durationMs - take);
    remaining -= take;
  }

  return slices;
}

/** 倒计时自然结束的时间点：不应把 App 后台停留的时间算进专注 */
export function countdownEndAt(timer: ActiveFocusTimer, now: number): number {
  if (timer.segmentStart === null || timer.plannedMs <= 0) return now;
  const before = timer.segments.reduce(
    (sum, segment) => sum + segmentDuration(segment),
    0,
  );
  const remainingBefore = Math.max(0, timer.plannedMs - before);
  return Math.min(now, timer.segmentStart + remainingBefore);
}

/**
 * App 被杀后重新启动时，上一次计时按「最后一次还活着的时间」结束。
 * 没有心跳记录的老数据退回到最后一个片段/开始时间，避免把关闭期间算进专注。
 */
export function abandonedFocusEndAt(
  timer: ActiveFocusTimer,
  now: number,
): number {
  const lastKnown =
    timer.lastSeenAt ??
    timer.segments[timer.segments.length - 1]?.end ??
    timer.startedAt;
  return Math.min(now, Math.max(timer.startedAt, lastKnown));
}

export function focusXpForDuration(
  durationMs: number,
  alreadyEarnedToday = 0,
): number {
  if (durationMs < FOCUS_XP_MIN_MS) return 0;
  const raw = Math.floor(durationMs / FOCUS_XP_UNIT_MS);
  const capped = Math.min(raw, FOCUS_XP_SESSION_CAP);
  const remainingDaily = Math.max(
    0,
    FOCUS_XP_DAILY_CAP - Math.max(0, alreadyEarnedToday),
  );
  return Math.max(0, Math.min(capped, remainingDaily));
}

export function formatClock(totalMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(totalMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 倒计时向上取整，避免最后一秒还没走完就显示 00:00 */
export function formatCountdown(remainingMs: number): string {
  return formatClock(Math.max(0, Math.ceil(remainingMs / 1000) * 1000));
}

export function formatFocusDuration(durationMs: number): string {
  if (durationMs <= 0) return t('focus.domain.zeroMin');
  if (durationMs < 60 * 1000) return t('focus.domain.lessThanMin');
  const totalMinutes = Math.floor(durationMs / (60 * 1000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return t('focus.domain.minutes', { count: minutes });
  return minutes > 0
    ? t('focus.domain.hoursMinutes', { hours, minutes })
    : t('focus.domain.hours', { hours });
}

export function formatHourRange(hour: number): string {
  const start = String(hour).padStart(2, '0');
  const end = String((hour + 1) % 24).padStart(2, '0');
  return `${start}:00–${end}:00`;
}

/** 通知栏/专注页标题只显示前几个字，避免长任务名挤成一团 */
export function shortenTitle(value: string, max = 14): string {
  const text = value.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

export interface FocusRange {
  period: FocusPeriod;
  fromDate: string;
  toDate: string;
}

/** 今天 / 本周（周一起）/ 本月 / 自定义，自定义会自动交换倒置的起止日期 */
export function focusRange(
  period: FocusPeriod,
  today: string,
  custom?: { fromDate: string; toDate: string },
): FocusRange {
  if (period === 'day') {
    return { period, fromDate: today, toDate: today };
  }

  if (period === 'week') {
    const fromDate = shiftLocalDate(today, -weekdayIndex(today));
    return { period, fromDate, toDate: shiftLocalDate(fromDate, 6) };
  }

  if (period === 'month') {
    const fromDate = `${today.slice(0, 7)}-01`;
    const [year, month] = fromDate.split('-').map(Number);
    const nextMonth =
      month === 12
        ? `${(year ?? 1970) + 1}-01-01`
        : `${year}-${String((month ?? 1) + 1).padStart(2, '0')}-01`;
    return { period, fromDate, toDate: shiftLocalDate(nextMonth, -1) };
  }

  const from = custom?.fromDate || today;
  const to = custom?.toDate || today;
  return from <= to
    ? { period, fromDate: from, toDate: to }
    : { period, fromDate: to, toDate: from };
}

export interface FocusSessionLike {
  id: string;
  taskId: string | null;
  taskTitle: string;
  durationMs: number;
  overtimeMs: number;
  startedAt: number;
  segments: FocusSegment[];
}

export interface FocusSlice {
  key: string;
  label: string;
  ms: number;
  overtimeMs: number;
  count: number;
}

export interface FocusStats {
  totalMs: number;
  /** 其中计划时间之外继续工作的部分 */
  overtimeMs: number;
  sessionCount: number;
  /** 按任务标题聚合，最多 6 项，余下合并为「其他」；周期任务按标题累计 */
  slices: FocusSlice[];
  /** 24 个小时段的专注毫秒数，用于时段柱状图 */
  byHour: number[];
  /** 最专注的小时（0-23）；没有记录时为 null */
  peakHour: number | null;
  peakMs: number;
}

/** 把专注片段按本地小时切开；不足 1 分钟的尾段也按比例计入 */
export function splitFocusHours(
  segments: readonly FocusSegment[],
  tz: string,
): number[] {
  const byHour = new Array<number>(24).fill(0);

  for (const segment of segments) {
    let cursor = segment.start;
    let remaining = segmentDuration(segment);
    while (remaining > 0) {
      const hour = localHour(cursor, tz);
      const step = Math.min(remaining, 60 * 1000 - (cursor % (60 * 1000)));
      byHour[hour] = (byHour[hour] ?? 0) + step;
      cursor += step;
      remaining -= step;
    }
  }

  return byHour;
}

export function buildFocusStats(
  sessions: readonly FocusSessionLike[],
  tz: string,
): FocusStats {
  const totalMs = sessions.reduce(
    (sum, session) => sum + Math.max(0, session.durationMs),
    0,
  );

  const totalOvertimeMs = sessions.reduce(
    (sum, session) => sum + Math.max(0, session.overtimeMs),
    0,
  );

  const groups = new Map<
    string,
    {
      label: string;
      ms: number;
      overtimeMs: number;
      count: number;
      latest: number;
    }
  >();

  for (const session of sessions) {
    // 周期任务每期会生成新的 task_id，按标题聚合才能把同一个习惯累计到一起
    const key = `title:${session.taskTitle.trim() || t('focus.domain.unnamedTask')}`;
    const existing = groups.get(key);
    if (existing) {
      existing.ms += Math.max(0, session.durationMs);
      existing.overtimeMs += Math.max(0, session.overtimeMs);
      existing.count += 1;
      if (session.startedAt >= existing.latest) {
        existing.latest = session.startedAt;
        existing.label = session.taskTitle;
      }
    } else {
      groups.set(key, {
        label: session.taskTitle,
        ms: Math.max(0, session.durationMs),
        overtimeMs: Math.max(0, session.overtimeMs),
        count: 1,
        latest: session.startedAt,
      });
    }
  }

  const ordered = [...groups.entries()]
    .map(([key, value]) => ({
      key,
      label: value.label || t('focus.domain.unnamedTask'),
      ms: value.ms,
      overtimeMs: value.overtimeMs,
      count: value.count,
    }))
    .sort((a, b) => b.ms - a.ms || a.label.localeCompare(b.label));

  const slices = ordered.slice(0, 6);
  const rest = ordered.slice(6);
  if (rest.length > 0) {
    slices.push({
      key: '__other',
      label: t('focus.domain.other'),
      ms: rest.reduce((sum, item) => sum + item.ms, 0),
      overtimeMs: rest.reduce((sum, item) => sum + item.overtimeMs, 0),
      count: rest.reduce((sum, item) => sum + item.count, 0),
    });
  }

  const byHour = new Array<number>(24).fill(0);
  for (const session of sessions) {
    const segments =
      session.segments.length > 0
        ? session.segments
        : [
            {
              start: session.startedAt,
              end: session.startedAt + Math.max(0, session.durationMs),
            },
          ];
    const part = splitFocusHours(segments, tz);
    for (let hour = 0; hour < 24; hour += 1) {
      byHour[hour] = (byHour[hour] ?? 0) + (part[hour] ?? 0);
    }
  }

  let peakHour: number | null = null;
  let peakMs = 0;
  for (let hour = 0; hour < 24; hour += 1) {
    const value = byHour[hour] ?? 0;
    if (value > peakMs) {
      peakMs = value;
      peakHour = hour;
    }
  }

  return {
    totalMs,
    overtimeMs: totalOvertimeMs,
    sessionCount: sessions.length,
    slices,
    byHour,
    peakHour,
    peakMs,
  };
}
