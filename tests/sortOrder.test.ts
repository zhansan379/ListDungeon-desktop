import { describe, expect, it } from 'vitest';
import { createTask, reorderTasks } from '../src/data/commands/taskCommands';
import {
  createCard,
  createDeck,
  moveDeck,
  reorderCards,
  reorderDecks,
  reorderFavorites,
  toggleCardFavorite,
} from '../src/data/commands/skillCommands';
import { listTaskItems } from '../src/data/services/taskService';
import { listFavorites } from '../src/data/services/favoriteService';
import {
  getDeckDetail,
  listDeckSummaries,
} from '../src/data/services/skillService';
import { T0, ctxAt, openTestDb } from './helpers/testDb';

describe('manual ordering', () => {
  it('persists open task order and keeps done tasks separate', async () => {
    const { db } = await openTestDb();
    const first = await createTask(db, ctxAt(), { title: '先做这个' });
    const second = await createTask(db, ctxAt(T0 + 1_000), {
      title: '再做这个',
    });
    const third = await createTask(db, ctxAt(T0 + 2_000), {
      title: '最后做这个',
    });

    await reorderTasks(db, ctxAt(T0 + 3_000), [third.id, first.id, second.id]);

    const items = await listTaskItems(db, 'open');
    expect(items.map((task) => task.id)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);
  });

  it('moves a deck up and down in the skill list', async () => {
    const { db } = await openTestDb();
    const first = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const second = await createDeck(db, ctxAt(T0 + 1_000), {
      name: '产品设计',
    });
    const third = await createDeck(db, ctxAt(T0 + 2_000), { name: '世界史' });

    await moveDeck(db, ctxAt(T0 + 3_000), {
      deckId: third.id,
      direction: 'up',
    });

    let summaries = await listDeckSummaries(db, T0);
    expect(summaries.map((item) => item.deck.id)).toEqual([
      first.id,
      third.id,
      second.id,
    ]);

    await moveDeck(db, ctxAt(T0 + 4_000), {
      deckId: first.id,
      direction: 'down',
    });

    summaries = await listDeckSummaries(db, T0);
    expect(summaries.map((item) => item.deck.id)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);
  });

  it('reorders decks by an explicit id list', async () => {
    const { db } = await openTestDb();
    const first = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const second = await createDeck(db, ctxAt(T0 + 1_000), {
      name: '产品设计',
    });
    const third = await createDeck(db, ctxAt(T0 + 2_000), { name: '世界史' });

    await reorderDecks(db, ctxAt(T0 + 3_000), [third.id, first.id, second.id]);

    const summaries = await listDeckSummaries(db, T0);
    expect(summaries.map((item) => item.deck.id)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);
  });

  it('reorders cards inside one section', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const first = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: '一',
      back: '一的答案',
    });
    const second = await createCard(db, ctxAt(T0 + 1_000), {
      deckId: deck.id,
      front: '二',
      back: '二的答案',
    });
    const third = await createCard(db, ctxAt(T0 + 2_000), {
      deckId: deck.id,
      front: '三',
      back: '三的答案',
    });

    await reorderCards(db, ctxAt(T0 + 3_000), {
      deckId: deck.id,
      chapterId: null,
      orderedIds: [third.id, first.id, second.id],
    });

    const detail = await getDeckDetail(db, deck.id);
    expect(detail?.cards.map((item) => item.card.id)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);
  });

  it('keeps favorite order stable across toggles', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });

    const cards = [];
    for (const front of ['一', '二', '三']) {
      cards.push(
        await createCard(db, ctxAt(T0), {
          deckId: deck.id,
          front,
          back: `${front}的答案`,
        }),
      );
    }

    const [c1, c2, c3] = cards;
    if (!c1 || !c2 || !c3) throw new Error('setup failed');

    await toggleCardFavorite(db, ctxAt(T0 + 1_000), c1.id);
    await toggleCardFavorite(db, ctxAt(T0 + 2_000), c2.id);
    await toggleCardFavorite(db, ctxAt(T0 + 3_000), c3.id);
    expect((await listFavorites(db)).map((item) => item.card.id)).toEqual([
      c1.id,
      c2.id,
      c3.id,
    ]);

    await reorderFavorites(db, ctxAt(T0 + 4_000), [c3.id, c1.id, c2.id]);
    expect((await listFavorites(db)).map((item) => item.card.id)).toEqual([
      c3.id,
      c1.id,
      c2.id,
    ]);

    // 新收藏追加到末尾
    const c4 = await createCard(db, ctxAt(T0 + 5_000), {
      deckId: deck.id,
      front: '四',
      back: '四的答案',
    });
    await toggleCardFavorite(db, ctxAt(T0 + 6_000), c4.id);
    expect((await listFavorites(db)).map((item) => item.card.id)).toEqual([
      c3.id,
      c1.id,
      c2.id,
      c4.id,
    ]);

    // 取消收藏后其余顺序不变
    await toggleCardFavorite(db, ctxAt(T0 + 7_000), c1.id);
    expect((await listFavorites(db)).map((item) => item.card.id)).toEqual([
      c3.id,
      c2.id,
      c4.id,
    ]);
  });
});
