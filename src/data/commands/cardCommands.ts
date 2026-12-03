import { localDate } from '../../domain/time';
import type { CardRow, DeckRow } from '../rows';
import type { RawSql } from '../driver';
import type { AppDatabase } from '../sqlite/appDatabase';
import { enqueue, type CommandContext } from './common';

export interface CreateCardInput {
  deckId: string;
  chapterId?: string | null;
  front: string;
  back: string;
  source?: string | null;
}

export async function createCard(
  db: AppDatabase,
  ctx: CommandContext,
  input: CreateCardInput,
): Promise<CardRow> {
  const front = input.front.trim();
  const back = input.back.trim();
  if (!front) throw new Error('CARD_CONTENT_REQUIRED');

  return db.write(async (tx) => {
    const deck = await tx.get<DeckRow>(
      'SELECT * FROM deck WHERE id = ? AND deleted_at IS NULL',
      [input.deckId],
    );
    if (!deck) throw new Error('DECK_NOT_FOUND');

    const chapterId = input.chapterId ?? null;
    if (chapterId) {
      const chapter = await tx.get<DeckRow>(
        'SELECT * FROM deck WHERE id = ? AND parent_id = ? AND deleted_at IS NULL',
        [chapterId, deck.id],
      );
      if (!chapter) throw new Error('CHAPTER_NOT_FOUND');
    }

    const order = await tx.get<{ n: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n
       FROM card
       WHERE deck_id = ? AND deleted_at IS NULL
         AND ((chapter_id IS NULL AND ? IS NULL) OR chapter_id = ?)`,
      [deck.id, chapterId, chapterId],
    );

    const row: CardRow = {
      id: ctx.newId(ctx.now),
      deck_id: deck.id,
      chapter_id: chapterId,
      front,
      back,
      source: input.source ?? null,
      sort_order: Number(order?.n ?? 0),
      created_at: ctx.now,
      updated_at: ctx.now,
      updated_by: ctx.deviceId,
      deleted_at: null,
      rev: 1,
      is_favorite: 0,
      favorite_order: 0,
    };

    await tx.exec(
      `INSERT INTO card (
         id, deck_id, chapter_id, front, back, source, sort_order,
         created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        row.id,
        row.deck_id,
        row.chapter_id,
        row.front,
        row.back,
        row.source,
        row.sort_order,
        row.created_at,
        row.updated_at,
        row.updated_by,
        row.deleted_at,
        row.rev,
      ],
    );

    await tx.exec(
      `INSERT INTO memory_state (
         card_id, last_interval_days, due_at, schedule_id,
         last_rating, review_count, stability, difficulty, retrievability,
         updated_at, in_study_pool
       ) VALUES (?,0,NULL,NULL,NULL,0,NULL,NULL,NULL,?,0)`,
      [row.id, ctx.now],
    );

    await enqueue(tx, 'entity', `card:${row.id}`, ctx.now);
    return row;
  });
}

export interface UpdateCardInput {
  cardId: string;
  front: string;
  back: string;
}

export async function updateCard(
  db: AppDatabase,
  ctx: CommandContext,
  input: UpdateCardInput,
): Promise<CardRow> {
  const front = input.front.trim();
  const back = input.back.trim();
  if (!front) throw new Error('CARD_CONTENT_REQUIRED');

  return db.write(async (tx) => {
    const card = await tx.get<CardRow>(
      'SELECT * FROM card WHERE id = ? AND deleted_at IS NULL',
      [input.cardId],
    );
    if (!card) throw new Error('CARD_NOT_FOUND');

    await tx.exec(
      `UPDATE card
       SET front = ?, back = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [front, back, ctx.now, ctx.deviceId, card.id],
    );
    await enqueue(tx, 'entity', `card:${card.id}`, ctx.now);

    return {
      ...card,
      front,
      back,
      updated_at: ctx.now,
      updated_by: ctx.deviceId,
      rev: card.rev + 1,
    };
  });
}

/** 删除卡片只做 tombstone，复习历史保留。 */
export async function deleteCard(
  db: AppDatabase,
  ctx: CommandContext,
  cardId: string,
): Promise<void> {
  await db.write(async (tx) => {
    await tx.exec(
      `UPDATE card
       SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ? AND deleted_at IS NULL`,
      [ctx.now, ctx.now, ctx.deviceId, cardId],
    );
    await enqueue(tx, 'entity', `card:${cardId}`, ctx.now);
  });
}

/** 切换收藏，返回新状态：1 收藏，0 取消。 */
/**
 * 加入/移出学习卡池。卡片始终留在原技能系，移出只改变队列可见性。
 */
async function upsertStudyPool(
  tx: RawSql,
  ctx: CommandContext,
  cardId: string,
  inPool: boolean,
): Promise<boolean> {
  const card = await tx.get<CardRow>(
    'SELECT * FROM card WHERE id = ? AND deleted_at IS NULL',
    [cardId],
  );
  if (!card) return false;

  const addedDate = inPool ? localDate(ctx.now, ctx.tz) : null;
  await tx.exec(
    `INSERT INTO memory_state (
       card_id, last_interval_days, due_at, schedule_id, last_rating,
       review_count, updated_at, in_study_pool, study_added_local_date
     ) VALUES (?,0,NULL,NULL,NULL,0,?,?,?)
     ON CONFLICT(card_id) DO UPDATE SET
       in_study_pool = excluded.in_study_pool,
       study_added_local_date = excluded.study_added_local_date,
       updated_at = excluded.updated_at`,
    [cardId, ctx.now, inPool ? 1 : 0, addedDate],
  );
  await enqueue(tx, 'entity', `card:${cardId}`, ctx.now);
  return true;
}

export async function setCardStudyPool(
  db: AppDatabase,
  ctx: CommandContext,
  cardId: string,
  inPool: boolean,
): Promise<void> {
  await db.write(async (tx) => {
    const ok = await upsertStudyPool(tx, ctx, cardId, inPool);
    if (!ok) throw new Error('CARD_NOT_FOUND');
  });
}

/** 批量加入/移出学习卡池，用于章节全选。 */
export async function setCardsStudyPool(
  db: AppDatabase,
  ctx: CommandContext,
  cardIds: readonly string[],
  inPool: boolean,
): Promise<void> {
  if (cardIds.length === 0) return;
  await db.write(async (tx) => {
    for (const cardId of cardIds) {
      await upsertStudyPool(tx, ctx, cardId, inPool);
    }
  });
}

/** 按给定顺序重排同一分支/未分组内的卡片。 */
export async function reorderCards(
  db: AppDatabase,
  ctx: CommandContext,
  input: {
    deckId: string;
    chapterId: string | null;
    orderedIds: string[];
  },
): Promise<void> {
  if (input.orderedIds.length === 0) return;
  await db.write(async (tx) => {
    for (let position = 0; position < input.orderedIds.length; position += 1) {
      const cardId = input.orderedIds[position];
      if (!cardId) continue;
      await tx.exec(
        `UPDATE card
         SET sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ? AND deck_id = ? AND deleted_at IS NULL
           AND ((chapter_id IS NULL AND ? IS NULL) OR chapter_id = ?)`,
        [
          position,
          ctx.now,
          ctx.deviceId,
          cardId,
          input.deckId,
          input.chapterId,
          input.chapterId,
        ],
      );
      await enqueue(tx, 'entity', `card:${cardId}`, ctx.now);
    }
  });
}

export async function toggleCardFavorite(
  db: AppDatabase,
  ctx: CommandContext,
  cardId: string,
): Promise<number> {
  return db.write(async (tx) => {
    const card = await tx.get<CardRow>(
      'SELECT * FROM card WHERE id = ? AND deleted_at IS NULL',
      [cardId],
    );
    if (!card) throw new Error('CARD_NOT_FOUND');

    const next = card.is_favorite ? 0 : 1;
    if (next === 1) {
      // 新收藏排到收藏夹末尾
      const order = await tx.get<{ n: number }>(
        `SELECT COALESCE(MAX(favorite_order), -1) + 1 AS n
         FROM card
         WHERE is_favorite = 1 AND deleted_at IS NULL`,
      );
      await tx.exec(
        `UPDATE card
         SET is_favorite = ?, favorite_order = ?,
             updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ?`,
        [next, Number(order?.n ?? 0), ctx.now, ctx.deviceId, cardId],
      );
    } else {
      await tx.exec(
        `UPDATE card
         SET is_favorite = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ?`,
        [next, ctx.now, ctx.deviceId, cardId],
      );
    }
    await enqueue(tx, 'entity', `card:${cardId}`, ctx.now);
    return next;
  });
}

/** 按给定顺序重排收藏夹。 */
export async function reorderFavorites(
  db: AppDatabase,
  ctx: CommandContext,
  orderedIds: string[],
): Promise<void> {
  if (orderedIds.length === 0) return;

  await db.write(async (tx) => {
    for (let position = 0; position < orderedIds.length; position += 1) {
      const cardId = orderedIds[position];
      if (!cardId) continue;
      await tx.exec(
        `UPDATE card
         SET favorite_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ? AND is_favorite = 1 AND deleted_at IS NULL`,
        [position, ctx.now, ctx.deviceId, cardId],
      );
      await enqueue(tx, 'entity', `card:${cardId}`, ctx.now);
    }
  });
}
