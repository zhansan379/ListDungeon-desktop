import type { RawSql } from '../driver';
import type { CardRow, MemoryStateRow } from '../rows';

/** 还没有 memory_state 行时的默认值：新卡、未安排、在学习卡池。 */
export function emptyMemoryState(card: CardRow): MemoryStateRow {
  return {
    card_id: card.id,
    last_interval_days: 0,
    due_at: null,
    schedule_id: null,
    last_rating: null,
    review_count: 0,
    stability: null,
    difficulty: null,
    retrievability: null,
    updated_at: card.updated_at,
    first_reviewed_at: null,
    first_review_local_date: null,
    in_study_pool: 1,
    study_added_local_date: null,
    fsrs_state: null,
    fsrs_lapses: null,
    fsrs_last_review: null,
  };
}

/** 批量取卡片记忆状态；调用方自行决定缺失时补默认值还是跳过。 */
export async function loadMemoryStateMap(
  tx: RawSql,
  cardIds: readonly string[],
): Promise<Map<string, MemoryStateRow>> {
  if (cardIds.length === 0) return new Map();
  const placeholders = cardIds.map(() => '?').join(',');
  const states = await tx.all<MemoryStateRow>(
    `SELECT * FROM memory_state WHERE card_id IN (${placeholders})`,
    [...cardIds],
  );
  return new Map(states.map((state) => [state.card_id, state]));
}
