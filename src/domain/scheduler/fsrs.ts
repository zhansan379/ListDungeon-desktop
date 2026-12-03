import {
  Rating as FsrsRating,
  State as FsrsState,
  fsrs,
  generatorParameters,
  type Card,
} from 'ts-fsrs';
import { DAY_MS } from '../time';
import type { MemorySnapshot, Rating } from '../types';
import type { Scheduler, ScheduleInput, ScheduleResult } from './types';

const RATING_MAP: Record<Rating, FsrsRating> = {
  again: FsrsRating.Again,
  hard: FsrsRating.Hard,
  good: FsrsRating.Good,
};

const DEFAULT_STABILITY = 1;
const DEFAULT_DIFFICULTY = 5;

type Engine = ReturnType<typeof fsrs>;

const engines = new Map<number, Engine>();

function engineFor(retention: number): Engine {
  const key = Math.round(retention * 100);
  let engine = engines.get(key);
  if (!engine) {
    engine = fsrs(
      generatorParameters({
        request_retention: retention,
        // 关闭随机模糊，保证同一输入得到同一到期时间
        enable_fuzz: false,
        enable_short_term: true,
        // 与产品口径一致：忘记后 10 分钟重来；新卡「认识」直接毕业
        learning_steps: ['10m'],
        relearning_steps: ['10m'],
      }),
    );
    engines.set(key, engine);
  }
  return engine;
}

function buildCard(state: MemorySnapshot, now: number): Card {
  const reviewCount = state.reviewCount ?? 0;
  const reviewedBefore = reviewCount > 0;
  const stability =
    state.stability && state.stability > 0
      ? state.stability
      : reviewedBefore
        ? Math.max(state.lastIntervalDays, DEFAULT_STABILITY)
        : 0;
  const difficulty =
    state.difficulty && state.difficulty > 0
      ? state.difficulty
      : reviewedBefore
        ? DEFAULT_DIFFICULTY
        : 0;
  const fsrsState =
    state.fsrsState != null
      ? (state.fsrsState as FsrsState)
      : stability > 0
        ? FsrsState.Review
        : FsrsState.New;
  const lastReviewedAt =
    state.lastReviewedAt ??
    (reviewedBefore && state.dueAt !== null
      ? state.dueAt - state.lastIntervalDays * DAY_MS
      : null);

  return {
    due: new Date(state.dueAt ?? now),
    stability,
    difficulty,
    scheduled_days: Math.max(0, Math.round(state.lastIntervalDays)),
    learning_steps: 0,
    reps: reviewCount,
    lapses: state.lapses ?? 0,
    state: fsrsState,
    last_review: lastReviewedAt !== null ? new Date(lastReviewedAt) : undefined,
  };
}

/**
 * FSRS-6 调度（P1）。
 * - 目标保留率来自设置，默认 0.90。
 * - 忘记 / 新卡模糊会进入 10 分钟学习步，沿用同一 scheduleId，不重复发经验。
 * - 学习步之外的评分生成新周期。
 */
export function createFsrsScheduler(retention = 0.9): Scheduler {
  const engine = engineFor(retention);
  const version = `fsrs-6@${retention.toFixed(2)}`;

  return {
    version,

    schedule(input: ScheduleInput): ScheduleResult {
      const { rating, state, now, newScheduleId } = input;
      const gradedScheduleId = state.scheduleId ?? newScheduleId();
      const record = engine.repeat(
        buildCard(state, now),
        new Date(now),
      ) as unknown as Record<number, { card: Card }>;
      const next = record[RATING_MAP[rating]]?.card;
      if (!next) throw new Error('FSRS_SCHEDULE_FAILED');
      const dueAt = next.due.getTime();
      const intervalDays = Math.max(0, Math.round((dueAt - now) / DAY_MS));
      const inLearningStep =
        next.state === FsrsState.Learning ||
        next.state === FsrsState.Relearning;
      const nextScheduleId = inLearningStep
        ? gradedScheduleId
        : newScheduleId();

      return {
        gradedScheduleId,
        nextScheduleId,
        intervalDays,
        dueAt,
        stability: next.stability,
        difficulty: next.difficulty,
        fsrsState: next.state,
        lapses: next.lapses,
        lastReviewedAt: now,
        nextState: {
          lastIntervalDays: intervalDays,
          lastRating: rating,
          scheduleId: nextScheduleId,
          dueAt,
          stability: next.stability,
          difficulty: next.difficulty,
          reviewCount: next.reps,
          lapses: next.lapses,
          fsrsState: next.state,
          lastReviewedAt: now,
        },
      };
    },
  };
}
