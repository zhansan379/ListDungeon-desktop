import { DAY_MS, localDate } from './time';

export type RepeatMode =
  'none' | 'daily' | 'weekly' | 'monthly' | 'custom' | 'range';

/** 兼容历史数据：weekdays/yearly 仍能被解析，但编辑器不再提供。 */
export type RepeatRule =
  | 'none'
  | 'daily'
  | 'weekdays'
  | 'weekly'
  | 'monthly'
  | 'yearly'
  | 'custom'
  | 'range';

export const REPEAT_LABELS: Record<RepeatRule, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',
  custom: '自定义',
  range: '日期范围',
};

export type CustomRepeatUnit = 'day' | 'week' | 'month' | 'year';

export interface RepeatSpec {
  mode: RepeatMode;
  unit: CustomRepeatUnit;
  interval: number;
  /** weekly / monthly 选中的天；1-7（周一=1）或 1-31 */
  days: number[];
  /** mode=range 时的起止日期（YYYY-MM-DD），范围内每天一期 */
  start: string;
  end: string;
}

export function isRepeatRule(value: string): value is RepeatRule {
  return value in REPEAT_LABELS;
}

/** 只判断是否重复，不需要锚点日期。 */
export function repeatModeOf(rule: string): RepeatMode {
  const value = String(rule ?? '').trim();
  if (!value || value === 'none' || value === 'custom') return 'none';
  if (value === 'daily') return 'daily';
  if (
    value === 'weekdays' ||
    value === 'weekly' ||
    value.startsWith('weekly:')
  ) {
    return 'weekly';
  }
  if (value === 'monthly' || value.startsWith('monthly:')) return 'monthly';
  if (value.startsWith('range:')) return 'range';
  if (value === 'yearly' || /^custom:\d+:(day|week|month|year)/.test(value)) {
    return 'custom';
  }
  return 'none';
}

export function isRepeatingRule(rule: string): boolean {
  return repeatModeOf(rule) !== 'none';
}

function makeSpec(
  mode: RepeatMode,
  unit: CustomRepeatUnit,
  interval: number,
  days: number[] = [],
  start = '',
  end = '',
): RepeatSpec {
  return { mode, unit, interval, days, start, end };
}

function clampInterval(value: number): number {
  const num = Number.isFinite(value) ? Math.round(value) : 1;
  return Math.min(365, Math.max(1, num));
}

function normalizeDays(
  days: readonly number[],
  min: number,
  max: number,
): number[] {
  const result: number[] = [];
  for (const raw of days) {
    const day = Math.round(Number(raw));
    if (!Number.isFinite(day) || day < min || day > max) continue;
    if (!result.includes(day)) result.push(day);
  }
  return result.sort((a, b) => a - b);
}

function parseDays(raw: string, min: number, max: number): number[] {
  return normalizeDays(
    raw
      .split(',')
      .map((item) => Number(item.trim()))
      .filter((item) => Number.isFinite(item)),
    min,
    max,
  );
}

function dateParts(
  epochMs: number,
  tz: string,
): { year: number; month: number; day: number } {
  const [year, month, day] = localDate(epochMs, tz).split('-').map(Number);
  return { year: year ?? 1970, month: month ?? 1, day: day ?? 1 };
}

function dayIndex(epochMs: number, tz: string): number {
  const { year, month, day } = dateParts(epochMs, tz);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

/** 周一=1 … 周日=7 */
export function weekdayOf(epochMs: number, tz: string): number {
  const dow = new Date(dayIndex(epochMs, tz) * DAY_MS).getUTCDay();
  return dow === 0 ? 7 : dow;
}

export function dayOfMonth(epochMs: number, tz: string): number {
  return dateParts(epochMs, tz).day;
}

function weekStartIndex(epochMs: number, tz: string): number {
  return dayIndex(epochMs, tz) - (weekdayOf(epochMs, tz) - 1);
}

function monthIndex(epochMs: number, tz: string): number {
  const { year, month } = dateParts(epochMs, tz);
  return year * 12 + (month - 1);
}

/**
 * 解析重复规则。锚点日期用于补全历史写法：
 * weekly/monthly/weekdays 没写具体日子时，取锚点的星期几/几号。
 */
export function parseRepeatSpec(
  rule: string,
  anchorMs: number,
  tz: string,
): RepeatSpec | null {
  const value = String(rule ?? '').trim();
  if (!value || value === 'none') return null;

  if (value === 'daily') {
    return makeSpec('daily', 'day', 1);
  }
  if (value === 'weekdays') {
    return makeSpec('weekly', 'week', 1, [1, 2, 3, 4, 5]);
  }
  if (value === 'weekly') {
    return makeSpec('weekly', 'week', 1, [weekdayOf(anchorMs, tz)]);
  }
  if (value.startsWith('weekly:')) {
    const days = parseDays(value.slice('weekly:'.length), 1, 7);
    if (!days.length) return null;
    return makeSpec('weekly', 'week', 1, days);
  }
  if (value === 'monthly') {
    return makeSpec('monthly', 'month', 1, [dayOfMonth(anchorMs, tz)]);
  }
  if (value.startsWith('monthly:')) {
    const days = parseDays(value.slice('monthly:'.length), 1, 31);
    if (!days.length) return null;
    return makeSpec('monthly', 'month', 1, days);
  }
  if (value === 'yearly') {
    return makeSpec('custom', 'year', 1);
  }
  if (value.startsWith('range:')) {
    const match = /^range:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(value);
    if (!match) return null;
    const first = match[1] ?? '';
    const second = match[2] ?? '';
    return makeSpec(
      'range',
      'day',
      1,
      [],
      first <= second ? first : second,
      first <= second ? second : first,
    );
  }

  const match = /^custom:(\d+):(day|week|month|year)(?::(.+))?$/.exec(value);
  if (!match) return null;
  const interval = clampInterval(Number(match[1]));
  const unit = match[2] as CustomRepeatUnit;
  let days: number[] = [];
  if (unit === 'week') days = parseDays(match[3] ?? '', 1, 7);
  else if (unit === 'month') days = parseDays(match[3] ?? '', 1, 31);
  if (unit === 'week' && !days.length) days = [weekdayOf(anchorMs, tz)];
  if (unit === 'month' && !days.length) days = [dayOfMonth(anchorMs, tz)];
  return makeSpec('custom', unit, interval, days);
}

export function encodeRepeatSpec(spec: RepeatSpec): string {
  if (spec.mode === 'none') return 'none';
  if (spec.mode === 'daily') return 'daily';
  if (spec.mode === 'range') {
    const start = spec.start <= spec.end ? spec.start : spec.end;
    const end = spec.start <= spec.end ? spec.end : spec.start;
    return `range:${start}:${end}`;
  }
  if (spec.mode === 'weekly') {
    const days = normalizeDays(spec.days, 1, 7);
    return `weekly:${(days.length ? days : [1]).join(',')}`;
  }
  if (spec.mode === 'monthly') {
    const days = normalizeDays(spec.days, 1, 31);
    return `monthly:${(days.length ? days : [1]).join(',')}`;
  }
  const interval = clampInterval(spec.interval);
  const base = `custom:${interval}:${spec.unit}`;
  if (spec.unit === 'week') {
    const days = normalizeDays(spec.days, 1, 7);
    return `${base}:${(days.length ? days : [1]).join(',')}`;
  }
  if (spec.unit === 'month') {
    const days = normalizeDays(spec.days, 1, 31);
    return `${base}:${(days.length ? days : [1]).join(',')}`;
  }
  return base;
}

function matches(
  spec: RepeatSpec,
  anchorMs: number,
  candidateMs: number,
  tz: string,
): boolean {
  switch (spec.unit) {
    case 'day': {
      const diff = dayIndex(candidateMs, tz) - dayIndex(anchorMs, tz);
      return diff >= 0 && diff % spec.interval === 0;
    }
    case 'week': {
      if (!spec.days.includes(weekdayOf(candidateMs, tz))) return false;
      const diff = Math.round(
        (weekStartIndex(candidateMs, tz) - weekStartIndex(anchorMs, tz)) / 7,
      );
      return diff >= 0 && diff % spec.interval === 0;
    }
    case 'month': {
      if (!spec.days.includes(dayOfMonth(candidateMs, tz))) return false;
      const diff = monthIndex(candidateMs, tz) - monthIndex(anchorMs, tz);
      return diff >= 0 && diff % spec.interval === 0;
    }
    case 'year': {
      const anchor = dateParts(anchorMs, tz);
      const candidate = dateParts(candidateMs, tz);
      if (candidate.month !== anchor.month || candidate.day !== anchor.day) {
        return false;
      }
      const diff = candidate.year - anchor.year;
      return diff >= 0 && diff % spec.interval === 0;
    }
    default:
      return false;
  }
}

function dateStrToDayIndex(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

/** 扫描上限：足够跨过一整轮周期（含闰年）。 */
function scanLimit(spec: RepeatSpec): number {
  switch (spec.unit) {
    case 'day':
      return spec.interval + 2;
    case 'week':
      return spec.interval * 7 + 8;
    case 'month':
      return spec.interval * 31 + 32;
    default:
      return spec.interval * 366 + 1500;
  }
}

/**
 * 从 fromMs 起（含当天）第一个符合规则的日子。
 * 编辑任务时用它把「开始日」对齐到用户选中的星期几/几号。
 */
export function firstOccurrence(
  rule: string,
  fromMs: number,
  tz: string,
): number | null {
  const spec = parseRepeatSpec(rule, fromMs, tz);
  if (!spec) return null;

  if (spec.mode === 'range') {
    const startIndex = dateStrToDayIndex(spec.start);
    const endIndex = dateStrToDayIndex(spec.end);
    if (!Number.isFinite(startIndex) || !Number.isFinite(endIndex)) {
      return null;
    }
    const current = dayIndex(fromMs, tz);
    if (current > endIndex) return null;
    if (current < startIndex) {
      return fromMs + (startIndex - current) * DAY_MS;
    }
    return fromMs;
  }

  let cursor = fromMs;
  const limit = scanLimit(spec);
  for (let i = 0; i < limit; i += 1) {
    if (matches(spec, fromMs, cursor, tz)) return cursor;
    cursor += DAY_MS;
  }
  return null;
}

/**
 * 计算下一次重复时间。custom 需要 custom:N:unit(:days) 格式。
 * 从上一期往后找第一个符合规则、且晚于 now 的日子。
 */
export function nextOccurrence(
  rule: string,
  fromMs: number,
  nowMs: number,
  tz: string,
): number | null {
  const spec = parseRepeatSpec(rule, fromMs, tz);
  if (!spec) return null;

  if (spec.mode === 'range') {
    const endIndex = dateStrToDayIndex(spec.end);
    if (!Number.isFinite(endIndex)) return null;
    let cursor = fromMs + DAY_MS;
    if (cursor <= nowMs) {
      const gap = Math.floor((nowMs - cursor) / DAY_MS) + 1;
      cursor += gap * DAY_MS;
    }
    return dayIndex(cursor, tz) <= endIndex ? cursor : null;
  }

  let cursor = fromMs + DAY_MS;
  if (cursor <= nowMs) {
    const gap = Math.floor((nowMs - cursor) / DAY_MS) + 1;
    cursor += gap * DAY_MS;
  }

  const limit = scanLimit(spec);
  for (let i = 0; i < limit; i += 1) {
    if (matches(spec, fromMs, cursor, tz)) return cursor;
    cursor += DAY_MS;
  }
  return null;
}

/**
 * 判断某天是否命中重复期次（含锚点当天，早于锚点的日期不算）。
 * 日历投影未来重复任务时使用；range 规则直接按起止日期判断。
 */
export function occursOn(
  rule: string,
  anchorMs: number,
  candidateMs: number,
  tz: string,
): boolean {
  const spec = parseRepeatSpec(rule, anchorMs, tz);
  if (!spec) return false;
  if (spec.mode === 'range') {
    const date = localDate(candidateMs, tz);
    return date >= spec.start && date <= spec.end;
  }
  return matches(spec, anchorMs, candidateMs, tz);
}
