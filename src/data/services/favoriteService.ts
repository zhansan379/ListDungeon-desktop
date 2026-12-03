import type { CardRow, MemoryStateRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';

export interface FavoriteCard {
  card: CardRow;
  state: MemoryStateRow;
  deckName: string;
  chapterName: string | null;
}

function emptyState(card: CardRow): MemoryStateRow {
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

export async function listFavorites(db: AppDatabase): Promise<FavoriteCard[]> {
  return db.read(async (tx) => {
    const rows = await tx.all<
      CardRow & { deck_name: string; chapter_name: string | null }
    >(
      `SELECT c.*, d.name AS deck_name, ch.name AS chapter_name
       FROM card c
       JOIN deck d ON d.id = c.deck_id AND d.deleted_at IS NULL
       LEFT JOIN deck ch ON ch.id = c.chapter_id AND ch.deleted_at IS NULL
       WHERE c.deleted_at IS NULL AND c.is_favorite = 1
       ORDER BY c.favorite_order ASC, c.created_at ASC, c.id ASC`,
    );

    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    const placeholders = ids.map(() => '?').join(',');
    const states = await tx.all<MemoryStateRow>(
      `SELECT * FROM memory_state WHERE card_id IN (${placeholders})`,
      ids,
    );
    const stateById = new Map(states.map((state) => [state.card_id, state]));

    return rows.map((row) => ({
      card: row,
      state: stateById.get(row.id) ?? emptyState(row),
      deckName: row.deck_name,
      chapterName: row.chapter_name,
    }));
  });
}
