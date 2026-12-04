import { describe, expect, it } from 'vitest';
import {
  buildStudyChart,
  formatStudyDate,
  formatStudyTick,
  type StudyDayPoint,
} from '../src/domain/studyChart';
import { shiftLocalDate } from '../src/domain/time';

function series(
  start: string,
  days: number,
  fill: (index: number) => Partial<StudyDayPoint> = () => ({}),
): StudyDayPoint[] {
  return Array.from({ length: days }, (_, index) => ({
    localDate: shiftLocalDate(start, index),
    newCount: 0,
    reviewCount: 0,
    ...fill(index),
  }));
}

describe('formatStudyDate', () => {
  it('formats M/D without leading zeros', () => {
    expect(formatStudyDate('2026-12-02')).toBe('12/2');
    expect(formatStudyDate('2026-01-09')).toBe('1/9');
  });
});

describe('formatStudyTick', () => {
  it('uses relative labels around today', () => {
    const today = '2026-12-02';
    expect(formatStudyTick('2026-12-02', today)).toBe('今天');
    expect(formatStudyTick('2026-12-03', today)).toBe('明天');
    expect(formatStudyTick('2026-12-04', today)).toBe('后天');
    expect(formatStudyTick('2026-12-01', today)).toBe('昨天');
    expect(formatStudyTick('2026-11-29', today)).toBe('3 天前');
    expect(formatStudyTick('2026-12-09', today)).toBe('7 天后');
    expect(formatStudyTick('2026-11-20', today)).toBe('11/20');
  });
});

describe('buildStudyChart', () => {
  it('returns an empty model for no points', () => {
    const chart = buildStudyChart([]);
    expect(chart.bars).toEqual([]);
    expect(chart.ticks).toEqual([]);
    expect(chart.maxTotal).toBe(0);
    expect(chart.totalCards).toBe(0);
    expect(chart.totalForecast).toBe(0);
    expect(chart.bestTotal).toBe(0);
  });

  it('scales bars to the busiest day and splits the stack', () => {
    const chart = buildStudyChart([
      { localDate: '2026-12-01', newCount: 3, reviewCount: 1 },
      { localDate: '2026-12-02', newCount: 1, reviewCount: 9 },
    ]);

    expect(chart.maxTotal).toBe(10);
    expect(chart.midTotal).toBe(5);
    expect(chart.totalNew).toBe(4);
    expect(chart.totalReview).toBe(10);
    expect(chart.totalCards).toBe(14);
    expect(chart.bars[0]).toMatchObject({
      total: 4,
      height: 40,
      newShare: 75,
      reviewShare: 25,
      forecastShare: 0,
    });
    expect(chart.bars[1]).toMatchObject({
      total: 10,
      height: 100,
      newShare: 10,
      reviewShare: 90,
    });
    expect(chart.bestDate).toBe('2026-12-02');
    expect(chart.bestTotal).toBe(10);
  });

  it('stacks pending cards as a forecast segment', () => {
    const chart = buildStudyChart(
      [
        { localDate: '2026-12-01', newCount: 2, reviewCount: 0 },
        {
          localDate: '2026-12-02',
          newCount: 3,
          reviewCount: 2,
          forecastCount: 5,
        },
      ],
      { today: '2026-12-02' },
    );

    expect(chart.maxTotal).toBe(10);
    expect(chart.totalForecast).toBe(5);
    expect(chart.totalCards).toBe(7);
    expect(chart.bars[1]).toMatchObject({
      total: 10,
      height: 100,
      newShare: 30,
      reviewShare: 20,
      forecastShare: 50,
      today: true,
    });
  });

  it('keeps tiny non-zero days visible', () => {
    const chart = buildStudyChart([
      { localDate: '2026-12-01', newCount: 0, reviewCount: 1 },
      { localDate: '2026-12-02', newCount: 0, reviewCount: 200 },
    ]);
    expect(chart.bars[0]?.height).toBe(4);
    expect(chart.bars[0]?.reviewShare).toBe(100);
  });

  it('places axis ticks across the window and ends on today', () => {
    const chart = buildStudyChart(series('2026-11-03', 30), {
      today: '2026-12-02',
    });
    const labels = chart.ticks.map((tick) => tick.label);
    expect(labels).toHaveLength(6);
    expect(labels[0]).toBe('11/3');
    expect(labels[labels.length - 1]).toBe('今天');
  });

  it('always includes today even between regular ticks', () => {
    const chart = buildStudyChart(series('2026-11-03', 30), {
      today: '2026-11-25',
    });
    expect(chart.ticks.some((tick) => tick.today)).toBe(true);
  });

  it('does not duplicate the last tick when it is close', () => {
    const chart = buildStudyChart(series('2026-11-19', 14), {
      today: '2026-12-02',
    });
    expect(chart.ticks.map((tick) => tick.label)).toEqual([
      '11/19',
      '11/22',
      '7 天前',
      '4 天前',
      '今天',
    ]);
  });

  it('clamps negative counts', () => {
    const chart = buildStudyChart([
      {
        localDate: '2026-12-01',
        newCount: -2,
        reviewCount: 3,
        forecastCount: -1,
      },
    ]);
    expect(chart.bars[0]).toMatchObject({
      newCount: 0,
      reviewCount: 3,
      forecastCount: 0,
    });
  });
});
