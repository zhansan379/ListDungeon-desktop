import { levelFromTotalXP } from './level';
import { shiftLocalDate } from './time';
import type { DailyStat, StatEvent } from './types';

interface MutableStat {
  localDate: string;
  taskCount: number;
  reviewCount: number;
  focusCount: number;
  xpGained: number;
  levelUpCount: number;
}

function ensure(map: Map<string, MutableStat>, localDate: string): MutableStat {
  const existing = map.get(localDate);
  if (existing) return existing;
  const created: MutableStat = {
    localDate,
    taskCount: 0,
    reviewCount: 0,
    focusCount: 0,
    xpGained: 0,
    levelUpCount: 0,
  };
  map.set(localDate, created);
  return created;
}

/**
 * 由事件流重算每日统计。
 * 入参必须按 (occurredAt, eventId) 升序，保证累计经验与等级跨越顺序正确。
 */
export function buildDailyStats(events: readonly StatEvent[]): DailyStat[] {
  const reversed = new Set<string>();
  const byId = new Map<string, StatEvent>();
  for (const event of events) {
    byId.set(event.eventId, event);
    if (event.reversesEventId) reversed.add(event.reversesEventId);
  }

  const stats = new Map<string, MutableStat>();
  let total = 0;

  for (const event of events) {
    const before = levelFromTotalXP(total).level;
    total += event.xp;
    const after = levelFromTotalXP(total).level;

    const stat = ensure(stats, event.localDate);
    stat.xpGained += event.xp;

    if (event.type === 'task_completed' && !reversed.has(event.eventId)) {
      stat.taskCount += 1;
    }
    if (event.type === 'review_recorded' && !reversed.has(event.eventId)) {
      stat.reviewCount += 1;
    }
    if (event.type === 'focus_completed' && !reversed.has(event.eventId)) {
      stat.focusCount += 1;
    }

    const delta = after - before;
    if (delta !== 0) {
      const targetDate = event.reversesEventId
        ? (byId.get(event.reversesEventId)?.localDate ?? event.localDate)
        : event.localDate;
      ensure(stats, targetDate).levelUpCount += delta;
    }
  }

  return [...stats.values()]
    .map<DailyStat>((stat) => ({
      localDate: stat.localDate,
      taskCount: stat.taskCount,
      reviewCount: stat.reviewCount,
      focusCount: stat.focusCount,
      xpGained: stat.xpGained,
      levelUpCount: Math.max(0, stat.levelUpCount),
      active: stat.taskCount > 0 || stat.reviewCount > 0 || stat.focusCount > 0,
    }))
    .sort((a, b) => a.localDate.localeCompare(b.localDate));
}

/**
 * 历史最长连续行动天数。
 * 入参按日期升序且不重复（daily_stat 的主键天然满足）。
 */
export function bestStreakFromDates(activeDates: readonly string[]): number {
  let best = 0;
  let run = 0;
  let previous = '';

  for (const date of activeDates) {
    run = previous && date === shiftLocalDate(previous, 1) ? run + 1 : 1;
    if (run > best) best = run;
    previous = date;
  }
  return best;
}

/**
 * 连续行动：今天有行动则从今天往前数；今天还没有行动但昨天有时，从昨天往前数。
 * 中断只停止计数，不扣任何内容。
 */
export function streakFromDates(
  activeDates: readonly string[],
  today: string,
): number {
  const set = new Set(activeDates);
  let cursor = today;

  if (!set.has(cursor)) {
    cursor = shiftLocalDate(today, -1);
    if (!set.has(cursor)) return 0;
  }

  let count = 0;
  while (set.has(cursor)) {
    count += 1;
    cursor = shiftLocalDate(cursor, -1);
  }
  return count;
}
