import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  deleteDeck,
  recordReview,
  updateDeck,
} from '../src/data/commands/skillCommands';
import { getDeck, getDeckDetail } from '../src/data/services/skillService';
import { T0, ctxAt, openTestDb } from './helpers/testDb';

describe('deck edit / delete', () => {
  it('renames a deck', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '旧名字' });

    const updated = await updateDeck(db, ctxAt(T0 + 1_000), {
      deckId: deck.id,
      name: '英语词汇',
    });

    expect(updated.name).toBe('英语词汇');
    expect(updated.rev).toBe(2);
    expect((await getDeck(db, deck.id))?.name).toBe('英语词汇');
  });

  it('rejects an empty deck name', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });

    await expect(
      updateDeck(db, ctxAt(T0), { deckId: deck.id, name: '   ' }),
    ).rejects.toThrow('DECK_NAME_REQUIRED');
  });

  it('deletes the deck and its cards as tombstones, keeping reviews', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const first = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: '问 1',
      back: '答 1',
    });
    await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: '问 2',
      back: '答 2',
    });
    await recordReview(db, ctxAt(T0), {
      cardId: first.id,
      rating: 'good',
    });

    const removedCards = await deleteDeck(db, ctxAt(T0 + 1_000), deck.id);

    expect(removedCards).toBe(2);
    expect(await getDeck(db, deck.id)).toBeUndefined();
    expect(await getDeckDetail(db, deck.id)).toBeNull();

    const cards = await db.read((tx) =>
      tx.all<{ deleted_at: number | null }>(
        'SELECT deleted_at FROM card WHERE deck_id = ?',
        [deck.id],
      ),
    );
    expect(cards).toHaveLength(2);
    expect(cards.every((card) => card.deleted_at !== null)).toBe(true);

    const reviews = await db.read((tx) =>
      tx.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM review WHERE card_id = ?',
        [first.id],
      ),
    );
    expect(reviews?.n).toBe(1);
  });

  it('is idempotent when deleting the same deck twice', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });

    expect(await deleteDeck(db, ctxAt(T0), deck.id)).toBe(0);
    expect(await deleteDeck(db, ctxAt(T0 + 1_000), deck.id)).toBe(0);
  });
});
