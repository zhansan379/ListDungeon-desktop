import type { RawSql } from '../driver';
import type { ReviewRow } from '../rows';

/** review 表写入语句：复习命令与导入共用，字段顺序只维护一份。 */
export const REVIEW_INSERT_SQL = `INSERT INTO review (
  id, card_id, schedule_id, next_schedule_id, rating, reviewed_at,
  local_date, elapsed_days, scheduled_interval_days, review_duration_ms,
  stability_before, stability_after,
  difficulty_before, difficulty_after, next_due_at,
  is_reward_eligible, algo_version, device_id
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

export function reviewInsertParams(review: ReviewRow): unknown[] {
  return [
    review.id,
    review.card_id,
    review.schedule_id,
    review.next_schedule_id ?? review.schedule_id,
    review.rating,
    review.reviewed_at,
    review.local_date ?? '',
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
  ];
}

export async function insertReviewRow(
  tx: RawSql,
  review: ReviewRow,
): Promise<void> {
  await tx.exec(REVIEW_INSERT_SQL, reviewInsertParams(review));
}
