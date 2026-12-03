import { levelFromTotalXP } from '../../domain/level';
import { createFsrsScheduler } from '../../domain/scheduler';
import { DAY_MS, localDate } from '../../domain/time';
import type { LevelInfo, MemorySnapshot, Rating } from '../../domain/types';
import { xpForReview } from '../../domain/xp';
import type {
  ActionEventRow,
  CardRow,
  MemoryStateRow,
  ReviewRow,
} from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';
import { applyEventToDailyStats } from '../services/statsService';
import {
  enqueue,
  getMetaNumber,
  insertEvent,
  nextSeq,
  totalXP,
  type CommandContext,
} from './common';

const RATINGS: readonly Rating[] = ['again', 'hard', 'good'];

function asRating(value: string): Rating {
  if ((RATINGS as readonly string[]).includes(value)) return value as Rating;
  throw new Error(`INVALID_RATING:${value}`);
}

export interface RecordReviewInput {
  cardId: string;
  rating: Rating;
  durationMs?: number;
}

export interface RecordReviewResult {
  xp: number;
  eligible: boolean;
  reviewId: string;
  gradedScheduleId: string;
  nextScheduleId: string;
  intervalDays: number;
  dueAt: number;
  levelBefore: LevelInfo;
  level: LevelInfo;
}

export async function recordReview(
  db: AppDatabase,
  ctx: CommandContext,
  input: RecordReviewInput,
): Promise<RecordReviewResult> {
  const rating = asRating(input.rating);

  return db.write(async (tx) => {
    const card = await tx.get<CardRow>(
      'SELECT * FROM card WHERE id = ? AND deleted_at IS NULL',
      [input.cardId],
    );
    if (!card) throw new Error('CARD_NOT_FOUND');

    const stateRow = await tx.get<MemoryStateRow>(
      'SELECT * FROM memory_state WHERE card_id = ?',
      [card.id],
    );

    const snapshot: MemorySnapshot = {
      lastIntervalDays: stateRow?.last_interval_days ?? 0,
      lastRating: (stateRow?.last_rating as Rating | null) ?? null,
      scheduleId: stateRow?.schedule_id ?? null,
      dueAt: stateRow?.due_at ?? null,
      stability: stateRow?.stability ?? null,
      difficulty: stateRow?.difficulty ?? null,
      reviewCount: stateRow?.review_count ?? 0,
      lapses: stateRow?.fsrs_lapses ?? 0,
      fsrsState: stateRow?.fsrs_state ?? null,
      lastReviewedAt: stateRow?.fsrs_last_review ?? null,
    };

    const previous = await tx.get<{ reviewed_at: number }>(
      `SELECT reviewed_at FROM review
       WHERE card_id = ?
       ORDER BY reviewed_at DESC, id DESC
       LIMIT 1`,
      [card.id],
    );

    const retention = await getMetaNumber(tx, 'target_retention', 0.9);
    const scheduler = createFsrsScheduler(retention);

    const schedule = scheduler.schedule({
      rating,
      state: snapshot,
      now: ctx.now,
      newScheduleId: () => ctx.newId(ctx.now),
    });

    const dedupeKey = `review:${card.id}:${schedule.gradedScheduleId}`;
    const priorReward = await tx.get<{ event_id: string }>(
      `SELECT e.event_id FROM action_event e
       WHERE e.dedupe_key = ? AND e.xp > 0
         AND NOT EXISTS (
           SELECT 1 FROM action_event r WHERE r.reverses_event_id = e.event_id
         )
       LIMIT 1`,
      [dedupeKey],
    );

    const isEarly = snapshot.dueAt !== null && snapshot.dueAt > ctx.now;
    const eligible = !priorReward && !isEarly;
    const xp = eligible ? xpForReview() : 0;

    const beforeXP = await totalXP(tx);
    const reviewId = ctx.newId(ctx.now);
    const reviewLocalDate = localDate(ctx.now, ctx.tz);
    const isFirstReview = (stateRow?.review_count ?? 0) === 0;
    const elapsedDays =
      previous === undefined
        ? null
        : Math.max(0, (ctx.now - previous.reviewed_at) / DAY_MS);

    const review: ReviewRow = {
      id: reviewId,
      card_id: card.id,
      schedule_id: schedule.gradedScheduleId,
      next_schedule_id: schedule.nextScheduleId,
      rating,
      reviewed_at: ctx.now,
      local_date: reviewLocalDate,
      elapsed_days: elapsedDays,
      scheduled_interval_days: schedule.intervalDays,
      review_duration_ms: input.durationMs ?? null,
      stability_before: stateRow?.stability ?? null,
      stability_after: schedule.stability ?? null,
      difficulty_before: stateRow?.difficulty ?? null,
      difficulty_after: schedule.difficulty ?? null,
      next_due_at: schedule.dueAt,
      is_reward_eligible: eligible ? 1 : 0,
      algo_version: scheduler.version,
      device_id: ctx.deviceId,
    };

    await tx.exec(
      `INSERT INTO review (
         id, card_id, schedule_id, next_schedule_id, rating, reviewed_at,
         local_date, elapsed_days, scheduled_interval_days, review_duration_ms,
         stability_before, stability_after,
         difficulty_before, difficulty_after, next_due_at,
         is_reward_eligible, algo_version, device_id
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        review.id,
        review.card_id,
        review.schedule_id,
        review.next_schedule_id,
        review.rating,
        review.reviewed_at,
        review.local_date,
        review.elapsed_days,
        review.scheduled_interval_days,
        review.review_duration_ms,
        review.stability_before,
        review.stability_after,
        review.difficulty_before,
        review.difficulty_after,
        review.next_due_at,
        review.is_reward_eligible,
        review.algo_version,
        review.device_id,
      ],
    );

    if (eligible) {
      const seq = await nextSeq(tx, ctx.deviceId);
      const event: ActionEventRow = {
        event_id: ctx.newId(ctx.now),
        type: 'review_recorded',
        source_type: 'review',
        source_id: review.id,
        deck_id: card.deck_id,
        dedupe_key: dedupeKey,
        xp,
        occurred_at: ctx.now,
        local_date: reviewLocalDate,
        tz: ctx.tz,
        reverses_event_id: null,
        algo_version: scheduler.version,
        app_version: ctx.appVersion,
        device_id: ctx.deviceId,
        seq,
        payload: JSON.stringify(review),
        synced_at: null,
      };
      await insertEvent(tx, event);
      await enqueue(tx, 'event', event.event_id, ctx.now);
      await applyEventToDailyStats(
        tx,
        {
          type: event.type,
          xp: event.xp,
          localDate: event.local_date,
          reversesEventId: event.reverses_event_id,
        },
        beforeXP,
      );
    }

    const firstReviewedAt = isFirstReview
      ? ctx.now
      : (stateRow?.first_reviewed_at ?? null);
    const firstReviewLocalDate = isFirstReview
      ? reviewLocalDate
      : (stateRow?.first_review_local_date ?? null);

    await tx.exec(
      `INSERT INTO memory_state (
         card_id, last_interval_days, due_at, schedule_id,
         last_rating, review_count, stability, difficulty, retrievability, updated_at,
         first_reviewed_at, first_review_local_date, in_study_pool,
         fsrs_state, fsrs_lapses, fsrs_last_review
       ) VALUES (?,?,?,?,?,1,?,?,NULL,?,?,?,1,?,?,?)
       ON CONFLICT(card_id) DO UPDATE SET
         last_interval_days = excluded.last_interval_days,
         due_at = excluded.due_at,
         schedule_id = excluded.schedule_id,
         last_rating = excluded.last_rating,
         review_count = memory_state.review_count + 1,
         stability = excluded.stability,
         difficulty = excluded.difficulty,
         fsrs_state = excluded.fsrs_state,
         fsrs_lapses = excluded.fsrs_lapses,
         fsrs_last_review = excluded.fsrs_last_review,
         updated_at = excluded.updated_at,
         in_study_pool = 1,
         first_reviewed_at = COALESCE(memory_state.first_reviewed_at, excluded.first_reviewed_at),
         first_review_local_date = COALESCE(memory_state.first_review_local_date, excluded.first_review_local_date)`,
      [
        card.id,
        schedule.intervalDays,
        schedule.dueAt,
        schedule.nextScheduleId,
        rating,
        schedule.stability ?? null,
        schedule.difficulty ?? null,
        ctx.now,
        firstReviewedAt,
        firstReviewLocalDate,
        schedule.fsrsState ?? null,
        schedule.lapses ?? null,
        schedule.lastReviewedAt ?? null,
      ],
    );

    await enqueue(tx, 'entity', `card:${card.id}`, ctx.now);

    return {
      xp,
      eligible,
      reviewId,
      gradedScheduleId: schedule.gradedScheduleId,
      nextScheduleId: schedule.nextScheduleId,
      intervalDays: schedule.intervalDays,
      dueAt: schedule.dueAt,
      levelBefore: levelFromTotalXP(beforeXP),
      level: levelFromTotalXP(beforeXP + xp),
    };
  });
}

export interface MarkCardKnownResult {
  dueAt: number;
  intervalDays: number;
}

/**
 * 标记熟识：不写复习记录、不发 XP，直接把下次到期排到 180 天后。
 * 下一个周期使用新的 scheduleId，到期后仍可正常结算复习经验。
 */
export async function markCardKnown(
  db: AppDatabase,
  ctx: CommandContext,
  cardId: string,
): Promise<MarkCardKnownResult> {
  return db.write(async (tx) => {
    const card = await tx.get<CardRow>(
      'SELECT * FROM card WHERE id = ? AND deleted_at IS NULL',
      [cardId],
    );
    if (!card) throw new Error('CARD_NOT_FOUND');

    const intervalDays = 180;
    const dueAt = ctx.now + intervalDays * DAY_MS;
    const scheduleId = ctx.newId(ctx.now);

    await tx.exec(
      `INSERT INTO memory_state (
         card_id, last_interval_days, due_at, schedule_id, last_rating,
         review_count, stability, difficulty, updated_at, in_study_pool,
         fsrs_state, fsrs_last_review
       ) VALUES (?,?,?,?,'good',0,?,5,?,1,2,?)
       ON CONFLICT(card_id) DO UPDATE SET
         last_interval_days = excluded.last_interval_days,
         due_at = excluded.due_at,
         schedule_id = excluded.schedule_id,
         last_rating = 'good',
         stability = excluded.stability,
         difficulty = COALESCE(memory_state.difficulty, excluded.difficulty),
         fsrs_state = 2,
         fsrs_last_review = excluded.fsrs_last_review,
         updated_at = excluded.updated_at,
         in_study_pool = 1`,
      [cardId, intervalDays, dueAt, scheduleId, intervalDays, ctx.now, ctx.now],
    );
    await enqueue(tx, 'entity', `card:${cardId}`, ctx.now);

    return { dueAt, intervalDays };
  });
}

export async function getMemoryState(
  db: AppDatabase,
  cardId: string,
): Promise<MemoryStateRow | undefined> {
  return db.read((tx) =>
    tx.get<MemoryStateRow>('SELECT * FROM memory_state WHERE card_id = ?', [
      cardId,
    ]),
  );
}
