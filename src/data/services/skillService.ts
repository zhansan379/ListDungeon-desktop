import { levelFromTotalXP } from '../../domain/level';
import type { LevelInfo } from '../../domain/types';
import { getMetaNumber } from '../commands/common';
import type {
  CardRow,
  DeckGroupRow,
  DeckRow,
  MemoryStateRow,
  ReviewRow,
} from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';

export interface DeckSummary {
  deck: DeckRow;
  cardCount: number;
  dueCount: number;
  newCount: number;
  masteredCount: number;
  deckXP: number;
  deckLevel: LevelInfo;
  /** 二级菜单用：该技能系下的章节，按 sort_order 排序。 */
  chapters: DeckRow[];
}

export interface DeckDetail {
  deck: DeckRow;
  chapters: DeckRow[];
  cards: CardWithState[];
  deckXP: number;
  deckLevel: LevelInfo;
}

export interface CardWithState {
  card: CardRow;
  state: MemoryStateRow;
}

export interface CardDetail extends CardWithState {
  lastReview: ReviewRow | null;
  chapter: DeckRow | null;
  chapters: DeckRow[];
}

export interface StudyQuota {
  /** 每天新学上限 */
  limit: number;
  /** 今天首次学习的卡片数 */
  used: number;
}

/**
 * 今日新学：今天首次学习的卡片数，按卡片去重。
 * 加入学习池不占额度，每天真正学几张由队列按上限控制；统计范围是所有技能系。
 */
export async function getStudyQuota(
  db: AppDatabase,
  today: string,
): Promise<StudyQuota> {
  return db.read(async (tx) => {
    const limit = await getMetaNumber(tx, 'new_card_daily_limit', 10);
    const row = await tx.get<{ n: number }>(
      `SELECT COUNT(*) AS n
       FROM memory_state m
       JOIN card c ON c.id = m.card_id
       WHERE c.deleted_at IS NULL
         AND m.first_review_local_date = ?`,
      [today],
    );
    return { limit, used: Number(row?.n ?? 0) };
  });
}

export async function listDeckGroups(db: AppDatabase): Promise<DeckGroupRow[]> {
  return db.read((tx) =>
    tx.all<DeckGroupRow>(
      `SELECT * FROM deck_group
       WHERE deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
    ),
  );
}

export async function listDeckSummaries(
  db: AppDatabase,
  now: number,
): Promise<DeckSummary[]> {
  return db.read(async (tx) => {
    const rows = await tx.all<
      DeckRow & {
        card_count: number;
        due_count: number;
        new_count: number;
        mastered_count: number;
        deck_xp: number;
      }
    >(
      `SELECT d.*,
         (SELECT COUNT(*) FROM card c
            WHERE c.deck_id = d.id AND c.deleted_at IS NULL) AS card_count,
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
              AND m.due_at IS NULL) AS new_count,
         (SELECT COUNT(*) FROM card c
            JOIN memory_state m ON m.card_id = c.id
            WHERE c.deck_id = d.id AND c.deleted_at IS NULL
              AND m.in_study_pool = 1
              AND m.last_interval_days >= 30) AS mastered_count,
         (SELECT COALESCE(SUM(e.xp), 0) FROM action_event e
            WHERE e.deck_id = d.id AND e.type = 'review_recorded') AS deck_xp
       FROM deck d
       WHERE d.deleted_at IS NULL AND d.parent_id IS NULL
       ORDER BY d.sort_order ASC, d.created_at ASC`,
      [now],
    );

    const chapterRows = await tx.all<DeckRow>(
      `SELECT * FROM deck
       WHERE deleted_at IS NULL AND parent_id IS NOT NULL
       ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
    );
    const chaptersByDeck = new Map<string, DeckRow[]>();
    for (const chapter of chapterRows) {
      if (!chapter.parent_id) continue;
      const bucket = chaptersByDeck.get(chapter.parent_id);
      if (bucket) bucket.push(chapter);
      else chaptersByDeck.set(chapter.parent_id, [chapter]);
    }

    return rows.map((row) => {
      const deckXP = Number(row.deck_xp ?? 0);
      return {
        deck: row,
        cardCount: Number(row.card_count),
        dueCount: Number(row.due_count),
        newCount: Number(row.new_count),
        masteredCount: Number(row.mastered_count),
        deckXP,
        deckLevel: levelFromTotalXP(deckXP),
        chapters: chaptersByDeck.get(row.id) ?? [],
      };
    });
  });
}

export async function getDeckProgress(
  db: AppDatabase,
  deckId: string,
): Promise<{ deckXP: number; deckLevel: LevelInfo }> {
  return db.read(async (tx) => {
    const row = await tx.get<{ xp: number }>(
      `SELECT COALESCE(SUM(xp), 0) AS xp
       FROM action_event
       WHERE deck_id = ? AND type = 'review_recorded'`,
      [deckId],
    );
    const deckXP = Number(row?.xp ?? 0);
    return { deckXP, deckLevel: levelFromTotalXP(deckXP) };
  });
}

export async function getDeck(
  db: AppDatabase,
  deckId: string,
): Promise<DeckRow | undefined> {
  return db.read((tx) =>
    tx.get<DeckRow>('SELECT * FROM deck WHERE id = ? AND deleted_at IS NULL', [
      deckId,
    ]),
  );
}

export async function getDeckDetail(
  db: AppDatabase,
  deckId: string,
): Promise<DeckDetail | null> {
  return db.read(async (tx) => {
    const deck = await tx.get<DeckRow>(
      'SELECT * FROM deck WHERE id = ? AND deleted_at IS NULL',
      [deckId],
    );
    if (!deck) return null;

    const xpRow = await tx.get<{ xp: number }>(
      `SELECT COALESCE(SUM(xp), 0) AS xp
       FROM action_event
       WHERE deck_id = ? AND type = 'review_recorded'`,
      [deckId],
    );
    const deckXP = Number(xpRow?.xp ?? 0);
    const deckLevel = levelFromTotalXP(deckXP);

    const chapters = await tx.all<DeckRow>(
      `SELECT * FROM deck
       WHERE parent_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
      [deckId],
    );

    const cards = await tx.all<CardRow>(
      `SELECT * FROM card
       WHERE deck_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
      [deckId],
    );
    if (cards.length === 0) {
      return { deck, chapters, cards: [], deckXP, deckLevel };
    }

    const ids = cards.map((card) => card.id);
    const placeholders = ids.map(() => '?').join(',');
    const states = await tx.all<MemoryStateRow>(
      `SELECT * FROM memory_state WHERE card_id IN (${placeholders})`,
      ids,
    );
    const stateById = new Map(states.map((state) => [state.card_id, state]));

    return {
      deck,
      chapters,
      cards: cards.flatMap((card) => {
        const state = stateById.get(card.id);
        return state ? [{ card, state }] : [];
      }),
      deckXP,
      deckLevel,
    };
  });
}

export async function getCardDetail(
  db: AppDatabase,
  cardId: string,
): Promise<CardDetail | null> {
  return db.read(async (tx) => {
    const card = await tx.get<CardRow>(
      'SELECT * FROM card WHERE id = ? AND deleted_at IS NULL',
      [cardId],
    );
    if (!card) return null;

    const state = await tx.get<MemoryStateRow>(
      'SELECT * FROM memory_state WHERE card_id = ?',
      [cardId],
    );
    const lastReview = await tx.get<ReviewRow>(
      `SELECT * FROM review
       WHERE card_id = ?
       ORDER BY reviewed_at DESC, id DESC
       LIMIT 1`,
      [cardId],
    );
    const chapter = card.chapter_id
      ? await tx.get<DeckRow>(
          'SELECT * FROM deck WHERE id = ? AND deleted_at IS NULL',
          [card.chapter_id],
        )
      : undefined;
    const chapters = await tx.all<DeckRow>(
      `SELECT * FROM deck
       WHERE parent_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
      [card.deck_id],
    );

    return {
      card,
      state: state ?? {
        card_id: cardId,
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
      },
      lastReview: lastReview ?? null,
      chapter: chapter ?? null,
      chapters,
    };
  });
}
