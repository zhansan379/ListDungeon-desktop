import type { CardRow, MemoryStateRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';
import { emptyMemoryState, loadMemoryStateMap } from './cardState';

export interface FavoriteCard {
  card: CardRow;
  state: MemoryStateRow;
  deckName: string;
  chapterName: string | null;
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
    const stateById = await loadMemoryStateMap(tx, ids);

    return rows.map((row) => ({
      card: row,
      state: stateById.get(row.id) ?? emptyMemoryState(row),
      deckName: row.deck_name,
      chapterName: row.chapter_name,
    }));
  });
}
