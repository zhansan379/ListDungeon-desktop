import { describe, expect, it } from 'vitest';
import {
  MONTH_WEEKDAYS,
  buildMonthGrid,
  monthLabel,
  monthOf,
  shiftMonth,
} from '../src/domain/monthGrid';

describe('monthGrid', () => {
  it('extracts and labels months', () => {
    expect(monthOf('2026-12-02')).toBe('2026-12');
    expect(monthLabel('2026-12')).toBe('2026年12月');
    expect(monthLabel('2026-01')).toBe('2026年1月');
  });

  it('shifts months across year boundaries', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-06', -14)).toBe('2025-04');
  });

  it('builds a Sunday-first December 2026 grid', () => {
    const grid = buildMonthGrid('2026-12');
    expect(grid.label).toBe('2026年12月');
    expect(grid.weeks).toHaveLength(5);
    expect(MONTH_WEEKDAYS).toEqual(['日', '一', '二', '三', '四', '五', '六']);

    const flat = grid.weeks.flat();
    expect(flat[0]!.date).toBe('2026-11-29');
    expect(flat[0]!.inMonth).toBe(false);
    expect(flat.at(-1)?.date).toBe('2027-01-02');

    const dec1 = flat.find((cell) => cell.date === '2026-12-01');
    expect(dec1).toMatchObject({ day: 1, inMonth: true });
    expect(flat.indexOf(dec1!)).toBe(2);

    const dec2 = flat.find((cell) => cell.date === '2026-12-02');
    expect(dec2).toMatchObject({ day: 2, inMonth: true });
    expect(flat.indexOf(dec2!)).toBe(3);
  });

  it('marks days from the next month as outside cells', () => {
    const february = buildMonthGrid('2027-02').weeks.flat();
    const mar1 = february.find((cell) => cell.date === '2027-03-01');
    expect(mar1).toMatchObject({ day: 1, inMonth: false });
  });
});
