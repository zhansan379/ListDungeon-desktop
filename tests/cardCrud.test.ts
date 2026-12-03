import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  deleteCard,
  recordReview,
  toggleCardFavorite,
  updateCard,
} from '../src/data/commands/skillCommands';
import {
  getCardDetail,
  getDeckDetail,
} from '../src/data/services/skillService';
import { T0, ctxAt, openTestDb } from './helpers/testDb';

async function setupCard() {
  const { db } = await openTestDb();
  const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
  const card = await createCard(db, ctxAt(), {
    deckId: deck.id,
    front: '什么是间隔效应？',
    back: '分散复习更容易形成长期记忆。',
  });
  return { db, deck, card };
}

describe('card edit / delete', () => {
  it('updates content without touching memory state or reviews', async () => {
    const { db, card } = await setupCard();
    await recordReview(db, ctxAt(T0), {
      cardId: card.id,
      rating: 'good',
    });

    const before = await getCardDetail(db, card.id);
    const updated = await updateCard(db, ctxAt(T0 + 1_000), {
      cardId: card.id,
      front: '间隔效应是什么？',
      back: '把复习分散到多个时间点。',
    });

    expect(updated.front).toBe('间隔效应是什么？');
    expect(updated.back).toBe('把复习分散到多个时间点。');
    expect(updated.rev).toBe(2);

    const after = await getCardDetail(db, card.id);
    expect(after?.card.front).toBe('间隔效应是什么？');
    expect(after?.state.last_interval_days).toBe(
      before?.state.last_interval_days,
    );
    expect(after?.state.review_count).toBe(before?.state.review_count);
    expect(after?.state.due_at).toBe(before?.state.due_at);
    expect(after?.lastReview?.id).toBe(before?.lastReview?.id);
  });

  it('deletes as a tombstone and keeps review history', async () => {
    const { db, card, deck } = await setupCard();
    await recordReview(db, ctxAt(T0), {
      cardId: card.id,
      rating: 'good',
    });

    await deleteCard(db, ctxAt(T0 + 1_000), card.id);

    expect(await getCardDetail(db, card.id)).toBeNull();

    const deckDetail = await getDeckDetail(db, deck.id);
    expect(deckDetail?.cards).toHaveLength(0);

    const row = await db.read((tx) =>
      tx.get<{ deleted_at: number | null }>(
        'SELECT deleted_at FROM card WHERE id = ?',
        [card.id],
      ),
    );
    expect(row?.deleted_at).toBe(T0 + 1_000);

    const reviews = await db.read((tx) =>
      tx.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM review WHERE card_id = ?',
        [card.id],
      ),
    );
    expect(reviews?.n).toBe(1);
  });

  it('rejects empty content', async () => {
    const { db, card } = await setupCard();

    await expect(
      updateCard(db, ctxAt(T0), {
        cardId: card.id,
        front: '   ',
        back: '答案',
      }),
    ).rejects.toThrow('CARD_CONTENT_REQUIRED');
  });

  it('enqueues entity changes for sync', async () => {
    const { db, card } = await setupCard();
    await db.write((tx) =>
      tx.exec(`DELETE FROM outbox WHERE kind = 'entity' AND ref_id = ?`, [
        `card:${card.id}`,
      ]),
    );

    await updateCard(db, ctxAt(T0), {
      cardId: card.id,
      front: '新题面',
      back: '新答案',
    });

    const outbox = await db.read((tx) =>
      tx.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbox
         WHERE kind = 'entity' AND ref_id = ?`,
        [`card:${card.id}`],
      ),
    );
    expect(outbox?.n).toBe(1);
  });

  it('toggles favorite without touching memory state', async () => {
    const { db, card } = await setupCard();

    expect((await getCardDetail(db, card.id))?.card.is_favorite).toBe(0);

    expect(await toggleCardFavorite(db, ctxAt(T0), card.id)).toBe(1);
    expect((await getCardDetail(db, card.id))?.card.is_favorite).toBe(1);

    await recordReview(db, ctxAt(T0 + 1_000), {
      cardId: card.id,
      rating: 'good',
    });
    expect((await getCardDetail(db, card.id))?.state.review_count).toBe(1);

    expect(await toggleCardFavorite(db, ctxAt(T0 + 2_000), card.id)).toBe(0);
    const detail = await getCardDetail(db, card.id);
    expect(detail?.card.is_favorite).toBe(0);
    expect(detail?.state.review_count).toBe(1);
  });
});
