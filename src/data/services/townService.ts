import {
  chunkTownBlocks,
  townCardScore,
  type TownCardState,
  type TownDeckInput,
} from '../../domain/town';
import type { AppDatabase } from '../sqlite/appDatabase';

interface TownDeckRow {
  id: string;
  name: string;
  group_name: string | null;
  card_count: number;
  learned_count: number;
  due_count: number;
  new_count: number;
}

interface TownCardRow {
  deck_id: string;
  chapter_id: string | null;
  chapter_name: string | null;
  review_count: number | null;
  last_interval_days: number | null;
}

/**
 * 城镇只读快照：顶层技能系 + 卡片进度。
 *
 * 全部从现有 deck / card / memory_state 派生，
 * 不新增表、不写库，因此也不参与迁移与同步。
 * 没有卡片的技能系不会返回，城镇里也就不会有一块空地。
 */
export async function listTownDecks(
  db: AppDatabase,
  now: number,
): Promise<TownDeckInput[]> {
  return db.read(async (tx) => {
    const rows = await tx.all<TownDeckRow>(
      `SELECT d.id,
              d.name,
              g.name AS group_name,
              (SELECT COUNT(*) FROM card c
                 WHERE c.deck_id = d.id AND c.deleted_at IS NULL) AS card_count,
              (SELECT COUNT(*) FROM card c
                 JOIN memory_state m ON m.card_id = c.id
                 WHERE c.deck_id = d.id AND c.deleted_at IS NULL
                   AND m.review_count > 0) AS learned_count,
              (SELECT COUNT(*) FROM card c
                 JOIN memory_state m ON m.card_id = c.id
                 WHERE c.deck_id = d.id AND c.deleted_at IS NULL
                   AND m.in_study_pool = 1
                   AND m.due_at IS NOT NULL AND m.due_at <= ?) AS due_count,
              (SELECT COUNT(*) FROM card c
                 JOIN memory_state m ON m.card_id = c.id
                 WHERE c.deck_id = d.id AND c.deleted_at IS NULL
                   AND m.in_study_pool = 1
                   AND m.review_count = 0
                   AND m.due_at IS NULL) AS new_count
         FROM deck d
         LEFT JOIN deck_group g ON g.id = d.group_id AND g.deleted_at IS NULL
        WHERE d.deleted_at IS NULL AND d.parent_id IS NULL
        ORDER BY d.sort_order ASC, d.created_at ASC, d.rowid ASC`,
      [now],
    );

    // 逐张取状态用于切内容块：楼高看的是「这一块」的间隔进度，不是技能系等级。
    const cards = await tx.all<TownCardRow>(
      `SELECT c.deck_id,
              c.chapter_id,
              ch.name AS chapter_name,
              m.review_count,
              m.last_interval_days
         FROM card c
         LEFT JOIN memory_state m ON m.card_id = c.id
         LEFT JOIN deck ch ON ch.id = c.chapter_id AND ch.deleted_at IS NULL
        WHERE c.deleted_at IS NULL
        ORDER BY c.deck_id ASC, c.sort_order ASC, c.rowid ASC`,
    );

    const statesByDeck = new Map<string, TownCardState[]>();
    for (const card of cards) {
      const learned = Number(card.review_count ?? 0) > 0;
      const state: TownCardState = {
        learned,
        score: townCardScore(Number(card.last_interval_days ?? 0), learned),
        chapterId: card.chapter_id ?? null,
        chapterName: card.chapter_name ?? null,
      };
      const bucket = statesByDeck.get(card.deck_id);
      if (bucket) bucket.push(state);
      else statesByDeck.set(card.deck_id, [state]);
    }

    return rows
      .map((row) => ({
        id: row.id,
        name: row.name,
        groupName: row.group_name ?? null,
        cardCount: Number(row.card_count),
        learnedCount: Number(row.learned_count),
        dueCount: Number(row.due_count),
        newCount: Number(row.new_count),
        blocks: chunkTownBlocks(statesByDeck.get(row.id) ?? []),
      }))
      .filter((deck) => deck.cardCount > 0);
  });
}
