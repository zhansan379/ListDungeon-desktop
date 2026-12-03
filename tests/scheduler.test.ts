import { describe, expect, it } from 'vitest';
import { mvpScheduler } from '../src/domain/scheduler';
import type { MemorySnapshot } from '../src/domain/types';
import { DAY, MINUTE, T0 } from './helpers/testDb';

function state(overrides: Partial<MemorySnapshot> = {}): MemorySnapshot {
  return {
    lastIntervalDays: 0,
    lastRating: null,
    scheduleId: null,
    dueAt: null,
    ...overrides,
  };
}

function idFactory(): () => string {
  let index = 0;
  return () => `s-${++index}`;
}

describe('mvpScheduler', () => {
  it('新卡 + 认识：1 天后到期，生成新周期', () => {
    const result = mvpScheduler.schedule({
      rating: 'good',
      state: state(),
      now: T0,
      newScheduleId: idFactory(),
    });

    expect(result.gradedScheduleId).toBe('s-1');
    expect(result.nextScheduleId).toBe('s-2');
    expect(result.intervalDays).toBe(1);
    expect(result.dueAt).toBe(T0 + DAY);
    expect(result.nextState.scheduleId).toBe('s-2');
    expect(result.nextState.lastIntervalDays).toBe(1);
  });

  it('认识按当前间隔推进：1 → 3 天', () => {
    const result = mvpScheduler.schedule({
      rating: 'good',
      state: state({ lastIntervalDays: 1, scheduleId: 'old' }),
      now: T0,
      newScheduleId: idFactory(),
    });

    expect(result.intervalDays).toBe(3);
    expect(result.gradedScheduleId).toBe('old');
    expect(result.nextScheduleId).toBe('s-1');
  });

  it('模糊：间隔减半，最少 1 天', () => {
    const result = mvpScheduler.schedule({
      rating: 'hard',
      state: state({ lastIntervalDays: 7, scheduleId: 'old' }),
      now: T0,
      newScheduleId: idFactory(),
    });

    expect(result.intervalDays).toBe(4);
    expect(result.dueAt).toBe(T0 + 4 * DAY);
  });

  it('模糊在零间隔时给 1 天', () => {
    const result = mvpScheduler.schedule({
      rating: 'hard',
      state: state({ lastIntervalDays: 0, scheduleId: 'old' }),
      now: T0,
      newScheduleId: idFactory(),
    });

    expect(result.intervalDays).toBe(1);
  });

  it('忘记：10 分钟后重试，间隔归零，沿用同一周期', () => {
    const result = mvpScheduler.schedule({
      rating: 'again',
      state: state({ lastIntervalDays: 7, scheduleId: 'old' }),
      now: T0,
      newScheduleId: idFactory(),
    });

    expect(result.intervalDays).toBe(0);
    expect(result.dueAt).toBe(T0 + 10 * MINUTE);
    expect(result.gradedScheduleId).toBe('old');
    expect(result.nextScheduleId).toBe('old');
    expect(result.nextState.lastIntervalDays).toBe(0);
  });

  it('认识在 30 天后翻倍，封顶 180 天', () => {
    const first = mvpScheduler.schedule({
      rating: 'good',
      state: state({ lastIntervalDays: 30, scheduleId: 'old' }),
      now: T0,
      newScheduleId: idFactory(),
    });
    expect(first.intervalDays).toBe(60);

    const second = mvpScheduler.schedule({
      rating: 'good',
      state: state({ lastIntervalDays: 60, scheduleId: 'old' }),
      now: T0,
      newScheduleId: idFactory(),
    });
    expect(second.intervalDays).toBe(120);

    const third = mvpScheduler.schedule({
      rating: 'good',
      state: state({ lastIntervalDays: 120, scheduleId: 'old' }),
      now: T0,
      newScheduleId: idFactory(),
    });
    expect(third.intervalDays).toBe(180);

    const fourth = mvpScheduler.schedule({
      rating: 'good',
      state: state({ lastIntervalDays: 180, scheduleId: 'old' }),
      now: T0,
      newScheduleId: idFactory(),
    });
    expect(fourth.intervalDays).toBe(180);
  });
});
