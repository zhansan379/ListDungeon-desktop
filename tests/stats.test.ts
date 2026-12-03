import { describe, expect, it, vi } from 'vitest';
import {
  buildDailyStats,
  bestStreakFromDates,
  streakFromDates,
} from '../src/domain/stats';
import { localDate } from '../src/domain/time';
import type { StatEvent } from '../src/domain/types';

describe('localDate', () => {
  it('uses the user IANA time zone, not UTC', () => {
    expect(localDate(Date.UTC(2026, 10, 29, 15, 59), 'Asia/Shanghai')).toBe(
      '2026-11-29',
    );
    expect(localDate(Date.UTC(2026, 10, 29, 16, 0), 'Asia/Shanghai')).toBe(
      '2026-11-30',
    );
  });

  it('supports other zones', () => {
    expect(localDate(Date.UTC(2026, 10, 29, 23, 30), 'Europe/Berlin')).toBe(
      '2026-11-30',
    );
  });

  it('falls back to fixed offsets when Intl is unavailable', () => {
    vi.stubGlobal('Intl', undefined);
    try {
      expect(localDate(Date.UTC(2026, 10, 29, 16, 0), 'Asia/Shanghai')).toBe(
        '2026-11-30',
      );
      expect(localDate(Date.UTC(2026, 10, 29, 16, 0), 'UTC+08:00')).toBe(
        '2026-11-30',
      );
      expect(localDate(Date.UTC(2026, 10, 29, 23, 30), 'UTC+09:00')).toBe(
        '2026-11-30',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('buildDailyStats', () => {
  it('aggregates active actions, XP and level-ups by local date', () => {
    const events: StatEvent[] = [
      {
        eventId: 'e1',
        type: 'task_completed',
        xp: 20,
        localDate: '2026-11-28',
        reversesEventId: null,
      },
      {
        eventId: 'e2',
        type: 'task_completed',
        xp: 40,
        localDate: '2026-11-29',
        reversesEventId: null,
      },
    ];

    const stats = buildDailyStats(events);
    expect(stats).toHaveLength(2);

    const day1 = stats.find((stat) => stat.localDate === '2026-11-28');
    expect(day1).toMatchObject({
      taskCount: 1,
      reviewCount: 0,
      xpGained: 20,
      levelUpCount: 0,
      active: true,
    });

    const day2 = stats.find((stat) => stat.localDate === '2026-11-29');
    expect(day2).toMatchObject({
      taskCount: 1,
      xpGained: 40,
      levelUpCount: 1,
      active: true,
    });
  });

  it('reversal removes the active action and the level-up it caused', () => {
    const events: StatEvent[] = [
      {
        eventId: 'e1',
        type: 'task_completed',
        xp: 40,
        localDate: '2026-11-29',
        reversesEventId: null,
      },
      {
        eventId: 'e2',
        type: 'task_reversed',
        xp: -40,
        localDate: '2026-11-30',
        reversesEventId: 'e1',
      },
    ];

    const stats = buildDailyStats(events);
    const day1 = stats.find((stat) => stat.localDate === '2026-11-29');
    const day2 = stats.find((stat) => stat.localDate === '2026-11-30');

    expect(day1).toMatchObject({ taskCount: 0, xpGained: 40, levelUpCount: 0 });
    expect(day2).toMatchObject({
      taskCount: 0,
      xpGained: -40,
      levelUpCount: 0,
    });
  });

  it('counts review events separately from tasks', () => {
    const events: StatEvent[] = [
      {
        eventId: 'r1',
        type: 'review_recorded',
        xp: 4,
        localDate: '2026-11-29',
        reversesEventId: null,
      },
      {
        eventId: 'r2',
        type: 'review_recorded',
        xp: 4,
        localDate: '2026-11-29',
        reversesEventId: null,
      },
    ];

    const [day] = buildDailyStats(events);
    expect(day).toMatchObject({
      taskCount: 0,
      reviewCount: 2,
      xpGained: 8,
      active: true,
    });
  });
});

describe('bestStreakFromDates', () => {
  it('returns the longest run even when it ends before today', () => {
    expect(
      bestStreakFromDates([
        '2026-11-01',
        '2026-11-02',
        '2026-11-03',
        '2026-11-10',
        '2026-11-11',
      ]),
    ).toBe(3);
  });

  it('returns 0 without activity', () => {
    expect(bestStreakFromDates([])).toBe(0);
  });
});

describe('streakFromDates', () => {
  it('counts consecutive active days ending today', () => {
    expect(
      streakFromDates(['2026-11-27', '2026-11-28', '2026-11-29'], '2026-11-29'),
    ).toBe(3);
  });

  it('allows the streak to end yesterday before today has activity', () => {
    expect(streakFromDates(['2026-11-27', '2026-11-28'], '2026-11-29')).toBe(2);
  });

  it('returns 0 when neither today nor yesterday is active', () => {
    expect(streakFromDates(['2026-11-27'], '2026-11-29')).toBe(0);
  });

  it('ignores gaps', () => {
    expect(
      streakFromDates(['2026-11-25', '2026-11-28', '2026-11-29'], '2026-11-29'),
    ).toBe(2);
  });
});
