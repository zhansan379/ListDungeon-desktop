import { describe, expect, it } from 'vitest';
import {
  buildActivityCalendar,
  monthsAgoStart,
  weekdayIndex,
  xpLevel,
} from '../src/domain/activityCalendar';
import type { DailyStat } from '../src/domain/types';

function stat(localDate: string, xpGained: number): DailyStat {
  return {
    localDate,
    taskCount: xpGained > 0 ? 1 : 0,
    reviewCount: 0,
    focusCount: 0,
    xpGained,
    levelUpCount: 0,
    active: xpGained > 0,
  };
}

describe('activityCalendar', () => {
  it('starts three natural months back and labels months', () => {
    const calendar = buildActivityCalendar(
      [stat('2026-12-02', 40), stat('2026-10-08', 20)],
      { today: '2026-12-02', months: 3 },
    );

    expect(calendar.from).toBe('2026-10-01');
    expect(calendar.weeks).toHaveLength(10);
    // 2026-10-01 是周四，周一开头补 3 个空格
    expect(calendar.weeks[0]!.cells.slice(0, 3)).toEqual([null, null, null]);
    expect(calendar.weeks[0]!.cells[3]).toMatchObject({
      localDate: '2026-10-01',
      level: 0,
    });
    expect(calendar.weeks.map((week) => week.monthLabel)).toEqual([
      '10月',
      '',
      '',
      '',
      '11月',
      '',
      '',
      '',
      '',
      '12月',
    ]);
    expect(calendar.weeks[9]!.cells.at(-1)).toBeNull();
    expect(calendar.activeDays).toBe(2);
  });

  it('keeps only cells inside the range and counts active days', () => {
    const calendar = buildActivityCalendar(
      [stat('2026-11-30', 80), stat('2026-12-01', 4), stat('2026-12-02', 0)],
      { today: '2026-12-02', months: 3 },
    );

    const cells = calendar.weeks.flatMap((week) => week.cells);
    const inRange = cells.filter((cell) => cell !== null);
    expect(inRange[0]?.localDate).toBe('2026-10-01');
    expect(inRange.at(-1)?.localDate).toBe('2026-12-02');
    expect(inRange).toHaveLength(63);
    expect(calendar.activeDays).toBe(2);
    expect(
      inRange.find((cell) => cell?.localDate === '2026-11-30')?.level,
    ).toBe(4);
    expect(
      inRange.find((cell) => cell?.localDate === '2026-12-02')?.level,
    ).toBe(0);
  });

  it('handles a month start that crosses the year boundary', () => {
    expect(monthsAgoStart('2026-01-15', 3)).toBe('2025-11-01');
    const calendar = buildActivityCalendar([], {
      today: '2026-01-15',
      months: 3,
    });
    expect(calendar.from).toBe('2025-11-01');
    expect(calendar.weeks.every((week) => week.cells.length === 7)).toBe(true);
  });

  it('maps weekday and xp levels', () => {
    expect(weekdayIndex('2026-10-01')).toBe(3);
    expect(weekdayIndex('2026-10-05')).toBe(0);
    expect([0, 1, 19, 20, 39, 40, 79, 80].map(xpLevel)).toEqual([
      0, 1, 1, 2, 2, 3, 3, 4,
    ]);
  });
});
