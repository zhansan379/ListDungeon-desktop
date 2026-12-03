import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  deleteChapter,
  moveCard,
  moveCardToChapter,
  moveChapter,
} from '../src/data/commands/skillCommands';
import {
  getDeckDetail,
  listDeckSummaries,
} from '../src/data/services/skillService';
import { T0, ctxAt, openTestDb } from './helpers/testDb';

async function setup() {
  const { db } = await openTestDb();
  const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
  const chapterOne = await createDeck(db, ctxAt(), {
    name: '第一章',
    parentId: deck.id,
  });
  const chapterTwo = await createDeck(db, ctxAt(), {
    name: '第二章',
    parentId: deck.id,
  });
  return { db, deck, chapterOne, chapterTwo };
}

describe('chapters', () => {
  it('only lists top-level decks as skill systems', async () => {
    const { db } = await setup();
    const summaries = await listDeckSummaries(db, T0);

    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.deck.name).toBe('英语词汇');
  });

  it('returns chapters in sort order and filters cards by chapter', async () => {
    const { db, deck, chapterOne, chapterTwo } = await setup();
    const first = await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapterOne.id,
      front: '问 1',
      back: '答 1',
    });
    const second = await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapterTwo.id,
      front: '问 2',
      back: '答 2',
    });

    const detail = await getDeckDetail(db, deck.id);
    expect(detail?.chapters.map((chapter) => chapter.name)).toEqual([
      '第一章',
      '第二章',
    ]);
    expect(
      detail?.cards.find((item) => item.card.id === first.id)?.card.chapter_id,
    ).toBe(chapterOne.id);
    expect(
      detail?.cards.find((item) => item.card.id === second.id)?.card.chapter_id,
    ).toBe(chapterTwo.id);
  });

  it('rejects a chapter from another deck', async () => {
    const { db, deck } = await setup();
    const otherDeck = await createDeck(db, ctxAt(), { name: '产品设计' });
    const otherChapter = await createDeck(db, ctxAt(), {
      name: '其他章节',
      parentId: otherDeck.id,
    });

    await expect(
      createCard(db, ctxAt(), {
        deckId: deck.id,
        chapterId: otherChapter.id,
        front: '问',
        back: '答',
      }),
    ).rejects.toThrow('CHAPTER_NOT_FOUND');
  });

  it('moves cards within a chapter and normalizes order', async () => {
    const { db, deck, chapterOne } = await setup();
    const first = await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapterOne.id,
      front: '问 1',
      back: '答 1',
    });
    const second = await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapterOne.id,
      front: '问 2',
      back: '答 2',
    });
    const third = await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapterOne.id,
      front: '问 3',
      back: '答 3',
    });

    expect(
      await moveCard(db, ctxAt(T0 + 1_000), {
        cardId: third.id,
        direction: 'up',
      }),
    ).toBe(true);

    const detail = await getDeckDetail(db, deck.id);
    const order = detail?.cards
      .filter((item) => item.card.chapter_id === chapterOne.id)
      .map((item) => item.card.id);
    expect(order).toEqual([first.id, third.id, second.id]);

    expect(
      await moveCard(db, ctxAt(T0 + 2_000), {
        cardId: first.id,
        direction: 'up',
      }),
    ).toBe(false);
  });

  it('moves chapters and unassigns cards when a chapter is deleted', async () => {
    const { db, deck, chapterOne, chapterTwo } = await setup();
    await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapterTwo.id,
      front: '问',
      back: '答',
    });

    expect(
      await moveChapter(db, ctxAt(T0 + 1_000), {
        chapterId: chapterTwo.id,
        direction: 'up',
      }),
    ).toBe(true);

    let detail = await getDeckDetail(db, deck.id);
    expect(detail?.chapters.map((chapter) => chapter.id)).toEqual([
      chapterTwo.id,
      chapterOne.id,
    ]);

    const unassigned = await deleteChapter(
      db,
      ctxAt(T0 + 2_000),
      chapterTwo.id,
    );
    expect(unassigned).toBe(1);

    detail = await getDeckDetail(db, deck.id);
    expect(detail?.chapters.map((chapter) => chapter.id)).toEqual([
      chapterOne.id,
    ]);
    expect(detail?.cards[0]?.card.chapter_id).toBeNull();
  });

  it('moves a card to another chapter', async () => {
    const { db, deck, chapterOne, chapterTwo } = await setup();
    const card = await createCard(db, ctxAt(), {
      deckId: deck.id,
      chapterId: chapterOne.id,
      front: '问',
      back: '答',
    });

    await moveCardToChapter(db, ctxAt(T0 + 1_000), {
      cardId: card.id,
      chapterId: chapterTwo.id,
    });

    const detail = await getDeckDetail(db, deck.id);
    expect(detail?.cards[0]?.card.chapter_id).toBe(chapterTwo.id);
  });
});
