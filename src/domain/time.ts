export const DEFAULT_TZ = 'Asia/Shanghai';
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;

/**
 * App 基座的 JS 引擎可能没有 Intl，因此所有时区计算都必须有纯 Date 回退。
 * 回退优先使用显式 UTC 偏移或常见时区表；未知 IANA 时区再退回设备当前偏移。
 * 注意：回退不处理夏令时，已知时区表按标准时给出。
 */
const KNOWN_OFFSET_MINUTES: Record<string, number> = {
  'Asia/Shanghai': 480,
  'Asia/Chongqing': 480,
  'Asia/Harbin': 480,
  'Asia/Hong_Kong': 480,
  'Asia/Macau': 480,
  'Asia/Taipei': 480,
  'Asia/Singapore': 480,
  'Asia/Tokyo': 540,
  'Asia/Seoul': 540,
  UTC: 0,
  'Europe/London': 0,
  'Europe/Berlin': 60,
  'America/New_York': -300,
  'America/Los_Angeles': -480,
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function hasIntl(): boolean {
  return typeof Intl !== 'undefined';
}

/**
 * Intl.DateTimeFormat 的构造在 Android WebView 上很贵。
 * 列表里每条任务都会取一次本地日期，必须复用同一个 formatter。
 */
let dateFormatter: Intl.DateTimeFormat | null = null;
let dateFormatterZone = '';

function getDateFormatter(tz: string): Intl.DateTimeFormat | null {
  if (!hasIntl()) return null;
  if (dateFormatter && dateFormatterZone === tz) return dateFormatter;
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatter = formatter;
    dateFormatterZone = tz;
    return formatter;
  } catch {
    return null;
  }
}

function intlLocalDate(epochMs: number, tz: string): string | null {
  const formatter = getDateFormatter(tz);
  if (!formatter) return null;
  try {
    const parts = formatter.formatToParts(new Date(epochMs));
    const pick = (type: string): string =>
      parts.find((part) => part.type === type)?.value ?? '';
    const year = pick('year');
    const month = pick('month');
    const day = pick('day');
    if (!year || !month || !day) return null;
    return `${year}-${month}-${day}`;
  } catch {
    return null;
  }
}

function parseUtcOffset(tz: string): number | null {
  const match = /^(?:UTC|GMT)([+-])(\d{2}):?(\d{2})$/.exec(tz);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

function formatUtcOffset(minutes: number): string {
  const sign = minutes >= 0 ? '+' : '-';
  const absolute = Math.abs(Math.round(minutes));
  return `UTC${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
}

function offsetMinutesFor(tz: string, epochMs: number): number {
  const explicit = parseUtcOffset(tz);
  if (explicit !== null) return explicit;

  const known = KNOWN_OFFSET_MINUTES[tz];
  if (known !== undefined) return known;

  // 未知 IANA 时区且没有 Intl 时，只能用设备当前偏移
  return -new Date(epochMs).getTimezoneOffset();
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  if (parseUtcOffset(tz) !== null) return true;
  if (KNOWN_OFFSET_MINUTES[tz] !== undefined) return true;
  if (!hasIntl()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/** 按指定时区得到 YYYY-MM-DD；没有 Intl 时走纯 Date 回退。 */
export function localDate(epochMs: number, tz: string): string {
  const viaIntl = intlLocalDate(epochMs, tz);
  if (viaIntl) return viaIntl;

  const shifted = new Date(epochMs + offsetMinutesFor(tz, epochMs) * MINUTE_MS);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate(),
  )}`;
}

function offsetFor(epochMs: number, tz: string): number {
  return offsetMinutesFor(tz, epochMs);
}

let hourFormatter: Intl.DateTimeFormat | null = null;
let hourFormatterZone = '';

function getHourFormatter(tz: string): Intl.DateTimeFormat | null {
  if (!hasIntl()) return null;
  if (hourFormatter && hourFormatterZone === tz) return hourFormatter;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: '2-digit',
      hourCycle: 'h23',
    });
    hourFormatter = formatter;
    hourFormatterZone = tz;
    return formatter;
  } catch {
    return null;
  }
}

/** 按指定时区得到小时（0-23）；用于专注时段统计 */
export function localHour(epochMs: number, tz: string): number {
  const formatter = getHourFormatter(tz);
  if (formatter) {
    try {
      const parts = formatter.formatToParts(new Date(epochMs));
      const hour = Number(parts.find((part) => part.type === 'hour')?.value);
      if (Number.isFinite(hour)) return Math.min(23, Math.max(0, hour));
    } catch {
      // 回退到固定偏移
    }
  }

  const shifted = new Date(epochMs + offsetFor(epochMs, tz) * MINUTE_MS);
  return shifted.getUTCHours();
}

/** 按指定时区把 YYYY-MM-DD 的某个时刻转成 epoch，避免依赖设备本地时区 */
export function localDateToEpochInZone(
  date: string,
  tz: string,
  hour = 0,
  minute = 0,
): number {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) {
    throw new Error('INVALID_LOCAL_DATE');
  }
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const firstGuess = wallClock - offsetMinutesFor(tz, wallClock) * MINUTE_MS;
  return wallClock - offsetMinutesFor(tz, firstGuess) * MINUTE_MS;
}

/** 设备当前时区；没有 Intl 时返回 UTC±HH:MM。结果缓存，避免每行任务都解析一次。 */
let cachedDeviceZone = '';

export function getDeviceTimeZone(): string {
  if (cachedDeviceZone) return cachedDeviceZone;
  if (hasIntl()) {
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (zone) {
        cachedDeviceZone = zone;
        return zone;
      }
    } catch {
      // 回退到固定偏移
    }
  }
  cachedDeviceZone = formatUtcOffset(-new Date().getTimezoneOffset());
  return cachedDeviceZone;
}

/** 日期字符串加减天数，按 UTC 日历计算，避免夏令时影响。 */
export function shiftLocalDate(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(epochMs: number, days: number): number {
  return epochMs + days * DAY_MS;
}

export function addMinutes(epochMs: number, minutes: number): number {
  return epochMs + minutes * MINUTE_MS;
}

/** 把 YYYY-MM-DD 转成设备本地当天的时间戳，默认当天 23:59。 */
export function localDateToEpoch(date: string, hour = 23, minute = 59): number {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) {
    throw new Error('INVALID_LOCAL_DATE');
  }
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}
