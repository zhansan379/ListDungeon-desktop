import {
  buildFocusStats,
  focusRange,
  type ActiveFocusTimer,
  type FocusPeriod,
  type FocusSegment,
  type FocusSessionLike,
  type FocusStats,
  type FocusTaskSpan,
} from '../../domain/focus';
import { localDateToEpochInZone, shiftLocalDate } from '../../domain/time';
import type { FocusSessionRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';

export const ACTIVE_FOCUS_META_KEY = 'focus_active_v1';
const ACTIVE_KEY = ACTIVE_FOCUS_META_KEY;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseSegments(raw: unknown): FocusSegment[] {
  if (!Array.isArray(raw)) return [];
  const segments: FocusSegment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const start = (item as { start?: unknown }).start;
    const end = (item as { end?: unknown }).end;
    if (!isFiniteNumber(start) || !isFiniteNumber(end)) continue;
    if (end > start) segments.push({ start, end });
  }
  return segments;
}

function parseTaskSpans(raw: unknown): FocusTaskSpan[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const spans: FocusTaskSpan[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const value = item as Partial<FocusTaskSpan>;
    if (!isFiniteNumber(value.at) || typeof value.taskTitle !== 'string') {
      continue;
    }
    spans.push({
      at: value.at,
      taskId: typeof value.taskId === 'string' ? value.taskId : null,
      taskTitle: value.taskTitle,
      tags: Array.isArray(value.tags)
        ? value.tags.filter((tag): tag is string => typeof tag === 'string')
        : [],
    });
  }
  return spans.length > 0 ? spans : undefined;
}

function parseActive(raw: string | null | undefined): ActiveFocusTimer | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ActiveFocusTimer>;
    if (
      typeof value.id !== 'string' ||
      typeof value.taskTitle !== 'string' ||
      (value.mode !== 'countdown' && value.mode !== 'stopwatch') ||
      !isFiniteNumber(value.startedAt)
    ) {
      return null;
    }
    return {
      id: value.id,
      phase: value.phase === 'break' ? 'break' : 'work',
      taskId: typeof value.taskId === 'string' ? value.taskId : null,
      taskTitle: value.taskTitle,
      tags: Array.isArray(value.tags)
        ? value.tags.filter((tag): tag is string => typeof tag === 'string')
        : [],
      mode: value.mode,
      plannedMs: isFiniteNumber(value.plannedMs) ? value.plannedMs : 0,
      startedAt: value.startedAt,
      segments: parseSegments(value.segments),
      segmentStart: isFiniteNumber(value.segmentStart)
        ? value.segmentStart
        : null,
      lastSeenAt: isFiniteNumber(value.lastSeenAt)
        ? value.lastSeenAt
        : undefined,
      taskSpans: parseTaskSpans(value.taskSpans),
      sourceFocusMs: isFiniteNumber(value.sourceFocusMs)
        ? value.sourceFocusMs
        : undefined,
    };
  } catch {
    return null;
  }
}

/** 正在进行的专注存在 meta 里：App 被杀、切后台都能按墙上时间恢复 */
export async function readActiveFocus(
  db: AppDatabase,
): Promise<ActiveFocusTimer | null> {
  return db.read(async (tx) => {
    const row = await tx.get<{ value: string }>(
      'SELECT value FROM meta WHERE key = ?',
      [ACTIVE_KEY],
    );
    return parseActive(row?.value);
  });
}

export async function writeActiveFocus(
  db: AppDatabase,
  timer: ActiveFocusTimer | null,
): Promise<void> {
  await db.write(async (tx) => {
    if (!timer) {
      await tx.exec('DELETE FROM meta WHERE key = ?', [ACTIVE_KEY]);
      return;
    }
    await tx.exec(
      `INSERT INTO meta(key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [ACTIVE_KEY, JSON.stringify(timer)],
    );
  });
}

export interface FocusStatsSnapshot {
  range: ReturnType<typeof focusRange>;
  stats: FocusStats;
  /** 同一范围内实际休息时长 */
  breakMs: number;
  breakCount: number;
}

function toSessionLike(row: FocusSessionRow): FocusSessionLike {
  let segments: FocusSegment[] = parseSegments(
    (() => {
      try {
        return JSON.parse(row.segments) as unknown;
      } catch {
        return [];
      }
    })(),
  );
  if (segments.length === 0) {
    segments = [
      {
        start: Number(row.started_at),
        end: Number(row.started_at) + Math.max(0, Number(row.duration_ms)),
      },
    ];
  }
  return {
    id: row.id,
    taskId: row.task_id,
    taskTitle: row.task_title,
    durationMs: Number(row.duration_ms) || 0,
    overtimeMs: Number(row.overtime_ms) || 0,
    startedAt: Number(row.started_at),
    segments,
  };
}

/**
 * 读取某个范围（今天/本周/本月/自定义）的专注会话并聚合。
 * 统计按会话开始日的墙上时间取数，和列表、日历口径一致。
 */
export async function readFocusStats(
  db: AppDatabase,
  options: {
    period: FocusPeriod;
    today: string;
    tz: string;
    custom?: { fromDate: string; toDate: string };
  },
): Promise<FocusStatsSnapshot> {
  const range = focusRange(options.period, options.today, options.custom);
  const fromEpoch = localDateToEpochInZone(range.fromDate, options.tz, 0, 0);
  const toExclusive = localDateToEpochInZone(
    shiftLocalDate(range.toDate, 1),
    options.tz,
    0,
    0,
  );

  return db.read(async (tx) => {
    const rows = await tx.all<FocusSessionRow>(
      `SELECT * FROM focus_session
       WHERE deleted_at IS NULL
         AND started_at >= ? AND started_at < ?
       ORDER BY started_at ASC`,
      [fromEpoch, toExclusive],
    );
    const breaks = await tx.get<{ total: number | null; n: number }>(
      `SELECT COALESCE(SUM(actual_ms), 0) AS total, COUNT(*) AS n
       FROM focus_break
       WHERE deleted_at IS NULL
         AND started_at >= ? AND started_at < ?`,
      [fromEpoch, toExclusive],
    );
    return {
      range,
      stats: buildFocusStats(rows.map(toSessionLike), options.tz),
      breakMs: Number(breaks?.total ?? 0),
      breakCount: Number(breaks?.n ?? 0),
    };
  });
}
