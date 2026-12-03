import { addDays, addMinutes } from '../time';
import type { Scheduler, ScheduleInput, ScheduleResult } from './types';

/**
 * 认识时按当前间隔推进下一档，不再依赖卡片等级：
 * 0 → 1 → 3 → 7 → 14 → 30 天，之后翻倍，封顶 180 天。
 */
function nextGoodInterval(lastIntervalDays: number): number {
  if (lastIntervalDays <= 0) return 1;
  if (lastIntervalDays < 3) return 3;
  if (lastIntervalDays < 7) return 7;
  if (lastIntervalDays < 14) return 14;
  if (lastIntervalDays < 30) return 30;
  return Math.min(180, Math.round(lastIntervalDays * 2));
}

/**
 * MVP 透明简化调度（PRD 9.4）。
 * - 认识：按当前间隔推进 1/3/7/14/30 天，之后翻倍，最长 180 天。
 * - 模糊：间隔减半，最少 1 天。
 * - 忘记：10 分钟后重试，间隔归零，沿用同一 scheduleId，不重复发经验。
 */
export const mvpScheduler: Scheduler = {
  version: 'mvp/v2',

  schedule(input: ScheduleInput): ScheduleResult {
    const { rating, state, now, newScheduleId } = input;
    const gradedScheduleId = state.scheduleId ?? newScheduleId();

    let intervalDays: number;
    let dueAt: number;
    let nextScheduleId: string;

    if (rating === 'again') {
      intervalDays = 0;
      dueAt = addMinutes(now, 10);
      nextScheduleId = gradedScheduleId;
    } else if (rating === 'hard') {
      intervalDays =
        state.lastIntervalDays <= 0
          ? 1
          : Math.max(1, Math.round(state.lastIntervalDays / 2));
      dueAt = addDays(now, intervalDays);
      nextScheduleId = newScheduleId();
    } else {
      intervalDays = nextGoodInterval(state.lastIntervalDays);
      dueAt = addDays(now, intervalDays);
      nextScheduleId = newScheduleId();
    }

    return {
      gradedScheduleId,
      nextScheduleId,
      intervalDays,
      dueAt,
      nextState: {
        lastIntervalDays: intervalDays,
        lastRating: rating,
        scheduleId: nextScheduleId,
        dueAt,
      },
    };
  },
};
