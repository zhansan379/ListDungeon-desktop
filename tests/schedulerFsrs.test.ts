import { describe, expect, it } from 'vitest';
import { createFsrsScheduler } from '../src/domain/scheduler';
import type { MemorySnapshot } from '../src/domain/types';

const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

function newCard(): MemorySnapshot {
  return {
    lastIntervalDays: 0,
    lastRating: null,
    scheduleId: null,
    dueAt: null,
    stability: null,
    difficulty: null,
    reviewCount: 0,
    lapses: 0,
    fsrsState: 0,
    lastReviewedAt: null,
  };
}

let counter = 0;
function ids() {
  return () => `s${++counter}`;
}

describe('createFsrsScheduler', () => {
  it('新卡「认识」毕业到多天后，并写入 stability/difficulty', () => {
    const scheduler = createFsrsScheduler(0.9);
    const result = scheduler.schedule({
      rating: 'good',
      state: newCard(),
      now: T0,
      newScheduleId: ids(),
    });

    expect(result.intervalDays).toBe(2);
    expect(result.dueAt).toBe(T0 + 2 * DAY);
    expect(result.stability).toBeGreaterThan(0);
    expect(result.difficulty).toBeGreaterThan(0);
    expect(result.fsrsState).toBe(2);
    expect(result.nextScheduleId).not.toBe(result.gradedScheduleId);
  });

  it('新卡「忘记」进入 10 分钟学习步，并沿用同一周期', () => {
    const scheduler = createFsrsScheduler(0.9);
    const result = scheduler.schedule({
      rating: 'again',
      state: newCard(),
      now: T0,
      newScheduleId: ids(),
    });

    expect(result.intervalDays).toBe(0);
    expect(result.dueAt).toBe(T0 + 10 * MINUTE);
    expect(result.nextScheduleId).toBe(result.gradedScheduleId);
    expect(result.fsrsState).toBe(1);
  });

  it('到期后复习会拉长间隔，稳定性增加', () => {
    const scheduler = createFsrsScheduler(0.9);
    const first = scheduler.schedule({
      rating: 'good',
      state: newCard(),
      now: T0,
      newScheduleId: ids(),
    });
    expect(first.nextState.stability).toBeGreaterThan(0);

    const second = scheduler.schedule({
      rating: 'good',
      state: first.nextState,
      now: first.dueAt,
      newScheduleId: ids(),
    });

    expect(second.intervalDays).toBeGreaterThan(first.intervalDays);
    expect(second.stability ?? 0).toBeGreaterThan(first.stability ?? 0);
  });

  it('目标保留率越高，间隔越短', () => {
    const sane = createFsrsScheduler(0.9).schedule({
      rating: 'good',
      state: newCard(),
      now: T0,
      newScheduleId: ids(),
    });
    const high = createFsrsScheduler(0.95).schedule({
      rating: 'good',
      state: newCard(),
      now: T0,
      newScheduleId: ids(),
    });

    expect(high.intervalDays).toBeLessThanOrEqual(sane.intervalDays);
  });

  it('关闭 fuzz 后同一输入结果稳定', () => {
    const a = createFsrsScheduler(0.9).schedule({
      rating: 'hard',
      state: newCard(),
      now: T0,
      newScheduleId: () => 'x',
    });
    const b = createFsrsScheduler(0.9).schedule({
      rating: 'hard',
      state: newCard(),
      now: T0,
      newScheduleId: () => 'x',
    });

    expect(a.dueAt).toBe(b.dueAt);
    expect(a.stability).toBe(b.stability);
  });
});
