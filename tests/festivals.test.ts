import { describe, expect, it } from 'vitest';
import { festivalOf, solarToLunar } from '../src/domain/festivals';

describe('solarToLunar', () => {
  it('converts known new year dates', () => {
    expect(solarToLunar('2024-02-10')).toMatchObject({
      year: 2024,
      month: 1,
      day: 1,
      leap: false,
    });
    expect(solarToLunar('2025-01-29')).toMatchObject({
      year: 2025,
      month: 1,
      day: 1,
      leap: false,
    });
    expect(solarToLunar('2026-02-17')).toMatchObject({
      year: 2026,
      month: 1,
      day: 1,
      leap: false,
    });
  });

  it('marks leap months', () => {
    const date = solarToLunar('2025-08-01');
    expect(date?.leap).toBe(true);
    expect(date?.month).toBe(6);
  });

  it('returns null outside the supported range', () => {
    expect(solarToLunar('1899-12-31')).toBeNull();
  });
});

describe('festivalOf', () => {
  it('marks traditional lunar festivals', () => {
    expect(festivalOf('2026-02-16')).toBe('除夕');
    expect(festivalOf('2026-02-17')).toBe('春节');
    expect(festivalOf('2026-03-03')).toBe('元宵节');
    expect(festivalOf('2026-06-19')).toBe('端午节');
    expect(festivalOf('2026-09-25')).toBe('中秋节');
    expect(festivalOf('2025-10-29')).toBe('重阳节');
  });

  it('marks solar festivals and qingming', () => {
    expect(festivalOf('2026-01-01')).toBe('元旦');
    expect(festivalOf('2026-04-05')).toBe('清明节');
    expect(festivalOf('2026-08-01')).toBe('建军节');
    expect(festivalOf('2026-10-01')).toBe('国庆节');
  });

  it('joins multiple festivals on the same day', () => {
    expect(festivalOf('2020-10-01')).toBe('国庆节·中秋节');
  });

  it('returns null for ordinary days', () => {
    expect(festivalOf('2026-12-04')).toBeNull();
  });
});
