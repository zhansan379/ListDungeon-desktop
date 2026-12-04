import { describe, expect, it } from 'vitest';
import {
  encodeRepeatSpec,
  firstOccurrence,
  isRepeatingRule,
  nextOccurrence,
  occursOn,
  parseRepeatSpec,
  repeatModeOf,
  weekdayOf,
} from '../src/domain/repeat';
import { DAY, T0 } from './helpers/testDb';

const TZ = 'Asia/Shanghai';

/** 2026-11-30 10:00 Asia/Shanghai（周一） */
const MON = Date.UTC(2026, 10, 30, 2, 0, 0);

describe('nextOccurrence', () => {
  it('advances daily and weekly', () => {
    expect(nextOccurrence('daily', T0, T0, TZ)).toBe(T0 + DAY);
    expect(nextOccurrence('weekly', T0, T0, TZ)).toBe(T0 + 7 * DAY);
  });

  it('skips weekends for legacy weekdays', () => {
    // 2026-11-29 是周日，下一个工作日是周一
    expect(nextOccurrence('weekdays', T0, T0, TZ)).toBe(T0 + DAY);
  });

  it('keeps advancing until after now', () => {
    expect(nextOccurrence('daily', T0, T0 + 3 * DAY + 1, TZ)).toBe(
      T0 + 4 * DAY,
    );
  });

  it('supports custom intervals', () => {
    expect(nextOccurrence('custom:2:day', T0, T0, TZ)).toBe(T0 + 2 * DAY);
    expect(nextOccurrence('custom:1:week', T0, T0, TZ)).toBe(T0 + 7 * DAY);
    expect(nextOccurrence('custom', T0, T0, TZ)).toBeNull();
  });

  it('returns null for none and custom', () => {
    expect(nextOccurrence('none', T0, T0, TZ)).toBeNull();
    expect(nextOccurrence('custom', T0, T0, TZ)).toBeNull();
  });

  it('walks through multiple selected weekdays', () => {
    // 周一、周四；周日之后先到周一
    expect(nextOccurrence('weekly:1,4', T0, T0, TZ)).toBe(T0 + DAY);
    expect(nextOccurrence('weekly:1,4', T0 + DAY, T0 + DAY, TZ)).toBe(
      T0 + 4 * DAY,
    );
  });

  it('walks through multiple selected month days', () => {
    const dec15 = Date.UTC(2026, 11, 15, 2, 0, 0);
    expect(nextOccurrence('monthly:15', T0, T0, TZ)).toBe(dec15);

    // 1 号和 15 号：15 号之后是下个月 1 号
    const dec16 = Date.UTC(2026, 11, 16, 2, 0, 0);
    const jan1 = Date.UTC(2027, 0, 1, 2, 0, 0);
    expect(nextOccurrence('monthly:1,15', dec16, dec16, TZ)).toBe(jan1);
  });

  it('skips months without the selected day', () => {
    const jan31 = Date.UTC(2027, 0, 31, 2, 0, 0);
    const mar31 = Date.UTC(2027, 2, 31, 2, 0, 0);
    // 2 月没有 31 号，直接跳到 3-31，不压到月末
    expect(nextOccurrence('monthly:31', jan31, jan31, TZ)).toBe(mar31);
  });

  it('supports every-N-week with selected weekdays', () => {
    // 每 2 周的周一、周四；从周一算起，先到本周四
    expect(nextOccurrence('custom:2:week:1,4', MON, MON, TZ)).toBe(
      MON + 3 * DAY,
    );
    // 周四之后，下一轮落在两周后的周一
    const thu = MON + 3 * DAY;
    expect(nextOccurrence('custom:2:week:1,4', thu, thu, TZ)).toBe(
      MON + 14 * DAY,
    );
  });

  it('supports yearly rules with leap days', () => {
    const leap = Date.UTC(2028, 1, 29, 2, 0, 0);
    const nextLeap = Date.UTC(2032, 1, 29, 2, 0, 0);
    expect(nextOccurrence('custom:1:year', leap, leap, TZ)).toBe(nextLeap);
  });
});

describe('firstOccurrence', () => {
  it('aligns the start date to a selected weekday', () => {
    // 周日开始，选周一/周四 → 首期是周一
    expect(firstOccurrence('weekly:1,4', T0, TZ)).toBe(T0 + DAY);
  });

  it('keeps the start date when it already matches', () => {
    expect(firstOccurrence('weekly:7', T0, TZ)).toBe(T0);
    expect(firstOccurrence('daily', T0, TZ)).toBe(T0);
  });

  it('returns null for one-off rules', () => {
    expect(firstOccurrence('none', T0, TZ)).toBeNull();
  });
});

describe('parseRepeatSpec', () => {
  it('fills legacy rules from the anchor date', () => {
    expect(parseRepeatSpec('weekly', T0, TZ)?.days).toEqual([7]);
    expect(parseRepeatSpec('monthly', T0, TZ)?.days).toEqual([29]);
    expect(parseRepeatSpec('weekdays', T0, TZ)?.days).toEqual([1, 2, 3, 4, 5]);
  });

  it('parses multi-select rules', () => {
    expect(parseRepeatSpec('weekly:5,1', T0, TZ)?.days).toEqual([1, 5]);
    expect(parseRepeatSpec('monthly:31,15', T0, TZ)?.days).toEqual([15, 31]);
    expect(parseRepeatSpec('custom:2:week:1,4', T0, TZ)).toEqual({
      mode: 'custom',
      unit: 'week',
      interval: 2,
      days: [1, 4],
      start: '',
      end: '',
    });
  });

  it('rejects bare custom and none', () => {
    expect(parseRepeatSpec('custom', T0, TZ)).toBeNull();
    expect(parseRepeatSpec('none', T0, TZ)).toBeNull();
  });
});

describe('encodeRepeatSpec', () => {
  it('round-trips multi-select rules', () => {
    const rule = encodeRepeatSpec({
      mode: 'weekly',
      unit: 'week',
      interval: 1,
      days: [4, 1],
      start: '',
      end: '',
    });
    expect(rule).toBe('weekly:1,4');
    expect(parseRepeatSpec(rule, T0, TZ)?.days).toEqual([1, 4]);

    expect(
      encodeRepeatSpec({
        mode: 'custom',
        unit: 'month',
        interval: 3,
        days: [1, 31],
        start: '',
        end: '',
      }),
    ).toBe('custom:3:month:1,31');
  });
});

describe('range mode', () => {
  const start = Date.UTC(2026, 11, 9, 2, 0, 0);
  const end = Date.UTC(2026, 11, 15, 2, 0, 0);
  const rule = 'range:2026-12-09:2026-12-15';

  it('parses and encodes the range', () => {
    const spec = parseRepeatSpec(rule, start, TZ);
    expect(spec?.mode).toBe('range');
    expect(spec?.start).toBe('2026-12-09');
    expect(spec?.end).toBe('2026-12-15');
    expect(repeatModeOf(rule)).toBe('range');
    expect(isRepeatingRule(rule)).toBe(true);
    expect(
      encodeRepeatSpec({
        mode: 'range',
        unit: 'day',
        interval: 1,
        days: [],
        start: '2026-12-15',
        end: '2026-12-09',
      }),
    ).toBe(rule);
  });

  it('aligns the first occurrence to the range start', () => {
    const before = Date.UTC(2026, 11, 1, 2, 0, 0);
    expect(firstOccurrence(rule, before, TZ)).toBe(start);
    expect(firstOccurrence(rule, start, TZ)).toBe(start);
    const middle = Date.UTC(2026, 11, 12, 2, 0, 0);
    expect(firstOccurrence(rule, middle, TZ)).toBe(middle);
    expect(firstOccurrence(rule, end + 7 * DAY, TZ)).toBeNull();
  });

  it('spawns the next day until the range ends', () => {
    expect(nextOccurrence(rule, start, start, TZ)).toBe(start + DAY);
    expect(nextOccurrence(rule, end - DAY, end - DAY, TZ)).toBe(end);
    // 最后一天完成后不再生成
    expect(nextOccurrence(rule, end, end, TZ)).toBeNull();
  });
});

describe('occursOn', () => {
  it('matches daily and weekly occurrences from the anchor', () => {
    expect(occursOn('daily', T0, T0, TZ)).toBe(true);
    expect(occursOn('daily', T0, T0 + 5 * DAY, TZ)).toBe(true);
    expect(occursOn('daily', T0, T0 - DAY, TZ)).toBe(false);
    expect(occursOn('weekly', T0, T0 + 7 * DAY, TZ)).toBe(true);
    expect(occursOn('weekly', T0, T0 + 3 * DAY, TZ)).toBe(false);
    expect(occursOn('weekly:1,4', T0, T0 + DAY, TZ)).toBe(true);
    expect(occursOn('weekly:1,4', T0, T0 + 2 * DAY, TZ)).toBe(false);
  });

  it('matches range rules inside the date window only', () => {
    const rule = 'range:2026-12-09:2026-12-15';
    const start = Date.UTC(2026, 11, 9, 2, 0, 0);
    const middle = Date.UTC(2026, 11, 12, 2, 0, 0);
    const after = Date.UTC(2026, 11, 16, 2, 0, 0);
    expect(occursOn(rule, start, start, TZ)).toBe(true);
    expect(occursOn(rule, start, middle, TZ)).toBe(true);
    expect(occursOn(rule, start, after, TZ)).toBe(false);
  });

  it('returns false for non-repeating rules', () => {
    expect(occursOn('none', T0, T0, TZ)).toBe(false);
    expect(occursOn('custom', T0, T0, TZ)).toBe(false);
  });
});

describe('repeatModeOf', () => {
  it('recognises repeating rules', () => {
    expect(repeatModeOf('none')).toBe('none');
    expect(repeatModeOf('custom')).toBe('none');
    expect(repeatModeOf('weekly:1,4')).toBe('weekly');
    expect(repeatModeOf('monthly:15')).toBe('monthly');
    expect(repeatModeOf('yearly')).toBe('custom');
    expect(isRepeatingRule('custom:2:day')).toBe(true);
    expect(isRepeatingRule('custom')).toBe(false);
  });
});

describe('weekdayOf', () => {
  it('uses Monday=1 … Sunday=7', () => {
    expect(weekdayOf(T0, TZ)).toBe(7);
    expect(weekdayOf(MON, TZ)).toBe(1);
  });
});
