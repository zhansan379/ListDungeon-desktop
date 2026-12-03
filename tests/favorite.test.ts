import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  deleteChapter,
  toggleCardFavorite,
} from '../src/data/commands/skillCommands';
import { listFavorites } from '../src/data/services/favoriteService';
import { ctxAt, openTestDb, T0 } from './helpers/testDb';

describe('favorites', () => {
  it('lists favorite cards with deck and chapter names', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const chapter = await createDeck(db, ctxAt(), {
      name: '第一章',
      parentId: deck.id,
    });
    const first = await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapter.id,
      front: '问 1',
      back: '答 1',
    });
    const second = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: '问 2',
      back: '答 2',
    });

    await toggleCardFavorite(db, ctxAt(T0), first.id);
    await toggleCardFavorite(db, ctxAt(T0 + 1_000), second.id);

    const favorites = await listFavorites(db);
    expect(favorites).toHaveLength(2);
    expect(favorites[0]?.deckName).toBe('英语词汇');
    expect(favorites[0]?.chapterName).toBe('第一章');
    expect(favorites[1]?.chapterName ?? null).toBeNull();
  });

  it('removes a card from favorites without deleting it', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const card = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: '问',
      back: '答',
    });

    await toggleCardFavorite(db, ctxAt(T0), card.id);
    expect(await listFavorites(db)).toHaveLength(1);

    await toggleCardFavorite(db, ctxAt(T0 + 1_000), card.id);
    expect(await listFavorites(db)).toHaveLength(0);

    const row = await db.read((tx) =>
      tx.get<{ deleted_at: number | null }>(
        'SELECT deleted_at FROM card WHERE id = ?',
        [card.id],
      ),
    );
    expect(row?.deleted_at).toBeNull();
  });

  it('keeps favorite cards after their chapter is deleted', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const chapter = await createDeck(db, ctxAt(), {
      name: '第一章',
      parentId: deck.id,
    });
    const card = await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapter.id,
      front: '问',
      back: '答',
    });
    await toggleCardFavorite(db, ctxAt(T0), card.id);

    await deleteChapter(db, ctxAt(T0 + 1_000), chapter.id);

    const favorites = await listFavorites(db);
    expect(favorites).toHaveLength(1);
    expect(favorites[0]?.chapterName ?? null).toBeNull();
  });
});
