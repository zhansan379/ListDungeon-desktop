import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  deleteDeck,
  recordReview,
  setCardStudyPool,
} from '../src/data/commands/skillCommands';
import { insertEvent } from '../src/data/commands/common';
import {
  filterExistingCardIds,
  getNewCardsByIds,
  getReviewBudget,
  getReviewQueue,
  getTodayPlan,
  listNewCardCandidates,
  pruneRemovedCards,
} from '../src/data/services/reviewQueue';
import { writeSettings } from '../src/data/services/settingsService';
import { getStudyQuota } from '../src/data/services/skillService';
import { DAY, MINUTE, T0, ctxAt, openTestDb } from './helpers/testDb';

async function setupDeck() {
  const { db } = await openTestDb();
  const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
  return { db, deck };
}

async function addCards(
  db: Awaited<ReturnType<typeof setupDeck>>['db'],
  deckId: string,
  count: number,
) {
  const cards = [];
  for (let index = 0; index < count; index += 1) {
    cards.push(
      await createCard(db, ctxAt(), {
        deckId,
        front: `题面 ${index + 1}`,
        back: `答案 ${index + 1}`,
      }),
    );
  }
  return cards;
}

async function makeDue(
  db: Awaited<ReturnType<typeof setupDeck>>['db'],
  cardId: string,
) {
  await recordReview(db, ctxAt(T0), { cardId, rating: 'again' });
}

const TODAY = '2026-11-29';

describe('getReviewQueue', () => {
  it('returns due cards and leaves cards outside the study pool out', async () => {
    const { db, deck } = await setupDeck();
    const [first] = await addCards(db, deck.id, 3);

    let queue = await getReviewQueue(db, { now: T0, today: TODAY });
    expect(queue).toHaveLength(0);

    await makeDue(db, first?.id ?? '');
    queue = await getReviewQueue(db, {
      now: T0 + 11 * MINUTE,
      today: TODAY,
    });
    expect(queue).toHaveLength(1);
    expect(queue[0]?.card.id).toBe(first?.id);
    expect(queue[0]?.isNew).toBe(false);
    expect(queue[0]?.rewarded).toBe(true);
  });

  it('serves pool cards within the daily new limit', async () => {
    const { db, deck } = await setupDeck();
    const cards = await addCards(db, deck.id, 5);
    for (const card of cards) {
      await setCardStudyPool(db, ctxAt(), card.id, true);
    }

    const queue = await getReviewQueue(db, { now: T0, today: TODAY });

    expect(queue).toHaveLength(5);
    expect(queue.every((item) => item.isNew)).toBe(true);
  });

  it('issues at most the daily new limit even with a pool backlog', async () => {
    const { db, deck } = await setupDeck();
    const cards = await addCards(db, deck.id, 20);
    for (const card of cards) {
      await setCardStudyPool(db, ctxAt(), card.id, true);
    }
    await writeSettings(db, { new_card_daily_limit: 10 });

    const firstDay = await getReviewQueue(db, { now: T0, today: TODAY });
    expect(firstDay).toHaveLength(10);

    // 当天学完这 10 张后，当天不再发放新卡
    for (const item of firstDay) {
      await recordReview(db, ctxAt(T0), {
        cardId: item.card.id,
        rating: 'good',
      });
    }
    const sameDay = await getReviewQueue(db, {
      now: T0 + 11 * MINUTE,
      today: TODAY,
    });
    expect(sameDay).toHaveLength(0);

    // 第二天仍只发放 10 张，积压不会叠加成 20
    const nextDay = await getReviewQueue(db, {
      now: T0 + DAY,
      today: '2026-11-30',
    });
    expect(nextDay.filter((item) => item.isNew)).toHaveLength(10);
  });

  it('stops due cards at the derived review limit', async () => {
    const { db, deck } = await setupDeck();
    const cards = await addCards(db, deck.id, 12);
    // 昨天首学并拖到 10 分钟后到期，今天只做复习
    const yesterday = T0 - DAY;
    for (const card of cards) {
      await recordReview(db, ctxAt(yesterday), {
        cardId: card.id,
        rating: 'again',
      });
    }
    // 每天新学 1 张 → 复习上限自动 = 10 张
    await writeSettings(db, { new_card_daily_limit: 1 });

    const queue = await getReviewQueue(db, { now: T0, today: TODAY });

    expect(queue).toHaveLength(10);
    expect(queue.every((item) => !item.isNew)).toBe(true);
  });

  it('lets due cards use the review budget before new cards', async () => {
    const { db, deck } = await setupDeck();
    const dueCards = await addCards(db, deck.id, 10);
    const newCards = await addCards(db, deck.id, 2);
    for (const card of newCards) {
      await setCardStudyPool(db, ctxAt(), card.id, true);
    }
    const yesterday = T0 - DAY;
    for (const card of dueCards) {
      await recordReview(db, ctxAt(yesterday), {
        cardId: card.id,
        rating: 'again',
      });
    }
    await writeSettings(db, { new_card_daily_limit: 1 });

    const queue = await getReviewQueue(db, { now: T0, today: TODAY });

    expect(queue.filter((item) => !item.isNew)).toHaveLength(10);
    expect(queue.filter((item) => item.isNew)).toHaveLength(0);
  });

  it('filters due cards by deck', async () => {
    const { db, deck } = await setupDeck();
    const other = await createDeck(db, ctxAt(), { name: '产品设计' });
    const [first] = await addCards(db, deck.id, 1);
    const [second] = await addCards(db, other.id, 1);
    await makeDue(db, first?.id ?? '');
    await makeDue(db, second?.id ?? '');

    const queue = await getReviewQueue(db, {
      now: T0 + 11 * MINUTE,
      today: TODAY,
      deckId: deck.id,
    });

    expect(queue).toHaveLength(1);
    expect(queue[0]?.card.deck_id).toBe(deck.id);
  });

  it('drops pooled cards when their deck is deleted', async () => {
    const { db, deck } = await setupDeck();
    const cards = await addCards(db, deck.id, 2);
    for (const card of cards) {
      await setCardStudyPool(db, ctxAt(), card.id, true);
    }
    const ids = cards.map((card) => card.id);

    let queue = await getReviewQueue(db, { now: T0, today: TODAY });
    expect(queue).toHaveLength(2);

    await deleteDeck(db, ctxAt(T0 + 1_000), deck.id);

    queue = await getReviewQueue(db, { now: T0 + 2_000, today: TODAY });
    expect(queue).toHaveLength(0);
    expect(await filterExistingCardIds(db, ids)).toEqual(new Set());
  });

  it('treats a reward reversed by server reconcile as unrewarded', async () => {
    const { db, deck } = await setupDeck();
    const [card] = await addCards(db, deck.id, 1);
    await makeDue(db, card?.id ?? '');

    const reward = await db.read((tx) =>
      tx.get<{ event_id: string; xp: number }>(
        `SELECT event_id, xp FROM action_event
         WHERE type = 'review_recorded' ORDER BY seq DESC LIMIT 1`,
      ),
    );
    if (!reward) throw new Error('reward event missing');

    await db.write(async (tx) => {
      await insertEvent(tx, {
        event_id: 'reconcile-test-1',
        type: 'server_reconcile',
        source_type: 'server',
        source_id: reward.event_id,
        deck_id: null,
        dedupe_key: `reconcile:${reward.event_id}`,
        xp: -reward.xp,
        occurred_at: T0 + 1_000,
        local_date: '2026-11-29',
        tz: 'Asia/Shanghai',
        reverses_event_id: reward.event_id,
        algo_version: null,
        app_version: 'test',
        device_id: 'server',
        seq: 1,
        payload: null,
        synced_at: null,
      });
    });

    const queue = await getReviewQueue(db, {
      now: T0 + 11 * MINUTE,
      today: TODAY,
    });
    expect(queue[0]?.card.id).toBe(card?.id);
    expect(queue[0]?.rewarded).toBe(false);
  });
});

describe('getReviewBudget', () => {
  it('derives the review limit and counts first studies separately', async () => {
    const { db, deck } = await setupDeck();
    const [first, second] = await addCards(db, deck.id, 2);

    await setCardStudyPool(db, ctxAt(), first?.id ?? '', true);
    await setCardStudyPool(db, ctxAt(), second?.id ?? '', true);

    let budget = await getReviewBudget(db, { now: T0, today: TODAY });
    expect(budget.newLearned).toBe(0);
    expect(budget.newPoolCount).toBe(2);
    // 复习上限默认跟随：新学 10 → 复习 100
    expect(budget.reviewLimit).toBe(budget.newLimit * 10);

    await recordReview(db, ctxAt(T0), {
      cardId: first?.id ?? '',
      rating: 'good',
    });
    await recordReview(db, ctxAt(T0), {
      cardId: second?.id ?? '',
      rating: 'good',
    });

    budget = await getReviewBudget(db, { now: T0, today: TODAY });
    expect(budget.newLearned).toBe(2);
    expect(budget.reviewed).toBe(0);
    expect(budget.remainingReviews).toBe(budget.reviewLimit - 2);

    const nextDay = T0 + DAY;
    await recordReview(db, ctxAt(nextDay), {
      cardId: first?.id ?? '',
      rating: 'good',
    });

    budget = await getReviewBudget(db, {
      now: nextDay,
      today: '2026-11-30',
    });
    expect(budget.newLearned).toBe(0);
    expect(budget.reviewed).toBe(1);
  });

  it('counts only due cards inside the study pool and the selected deck', async () => {
    const { db, deck } = await setupDeck();
    const other = await createDeck(db, ctxAt(), { name: '产品设计' });
    const [mine] = await addCards(db, deck.id, 1);
    const [outside] = await addCards(db, other.id, 1);
    await addCards(db, deck.id, 1);
    await setCardStudyPool(db, ctxAt(), mine?.id ?? '', true);
    await setCardStudyPool(db, ctxAt(), outside?.id ?? '', true);
    await makeDue(db, mine?.id ?? '');
    await makeDue(db, outside?.id ?? '');

    const budget = await getReviewBudget(db, {
      now: T0 + 11 * MINUTE,
      today: TODAY,
      deckId: deck.id,
    });
    expect(budget.dueCount).toBe(1);
    expect(budget.newPoolCount).toBe(0);
  });
});

describe('getTodayPlan', () => {
  it('returns the number of new cards the queue will actually serve', async () => {
    const { db, deck } = await setupDeck();
    const cards = await addCards(db, deck.id, 20);
    for (const card of cards) {
      await setCardStudyPool(db, ctxAt(), card.id, true);
    }
    await writeSettings(db, { new_card_daily_limit: 10 });

    const plan = await getTodayPlan(db, { now: T0, today: TODAY });

    expect(plan).toEqual({ due: 0, newCards: 10, total: 10 });
  });

  it('lets due cards take the review budget first', async () => {
    const { db, deck } = await setupDeck();
    const dueCards = await addCards(db, deck.id, 10);
    const newCards = await addCards(db, deck.id, 2);
    for (const card of newCards) {
      await setCardStudyPool(db, ctxAt(), card.id, true);
    }
    const yesterday = T0 - DAY;
    for (const card of dueCards) {
      await recordReview(db, ctxAt(yesterday), {
        cardId: card.id,
        rating: 'again',
      });
    }
    await writeSettings(db, { new_card_daily_limit: 1 });

    const plan = await getTodayPlan(db, { now: T0, today: TODAY });

    expect(plan).toEqual({ due: 10, newCards: 0, total: 10 });
  });
});

describe('getStudyQuota', () => {
  it('counts first studies, not pool additions', async () => {
    const { db, deck } = await setupDeck();
    const [first] = await addCards(db, deck.id, 1);

    await setCardStudyPool(db, ctxAt(), first?.id ?? '', true);
    let quota = await getStudyQuota(db, TODAY);
    expect(quota.used).toBe(0);
    expect(quota.limit).toBe(10);
    expect(quota.addedToday).toBe(1);

    await recordReview(db, ctxAt(T0), {
      cardId: first?.id ?? '',
      rating: 'good',
    });
    quota = await getStudyQuota(db, TODAY);
    expect(quota.used).toBe(1);

    await setCardStudyPool(db, ctxAt(), first?.id ?? '', false);
    quota = await getStudyQuota(db, TODAY);
    expect(quota.addedToday).toBe(0);
  });
});

describe('new-card candidates', () => {
  it('lists unlearned cards even when they are not in the study pool', async () => {
    const { db, deck } = await setupDeck();
    const cards = await addCards(db, deck.id, 3);

    let candidates = await listNewCardCandidates(db, { deckId: deck.id });
    expect(candidates).toHaveLength(3);
    expect(candidates.every((item) => item.isNew)).toBe(true);

    await setCardStudyPool(db, ctxAt(), cards[0]?.id ?? '', false);
    candidates = await listNewCardCandidates(db, { deckId: deck.id });
    expect(candidates).toHaveLength(3);
  });

  it('lists unlearned cards across every deck when no deck is selected', async () => {
    const { db, deck } = await setupDeck();
    await addCards(db, deck.id, 2);
    const other = await createDeck(db, ctxAt(), { name: '另一套技能系' });
    await addCards(db, other.id, 3);

    const candidates = await listNewCardCandidates(db);
    expect(candidates).toHaveLength(5);
    expect(new Set(candidates.map((item) => item.deckName))).toEqual(
      new Set(['英语词汇', '另一套技能系']),
    );
  });

  it('loads selected new cards by id', async () => {
    const { db, deck } = await setupDeck();
    const cards = await addCards(db, deck.id, 3);
    const ids = [cards[0]?.id ?? '', cards[2]?.id ?? ''];

    const items = await getNewCardsByIds(db, ids);
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.isNew)).toBe(true);
    expect(items.map((item) => item.card.id)).toEqual(ids);
  });
});

describe('pruneRemovedCards', () => {
  it('keeps the current position when the current card is removed', () => {
    const pruned = pruneRemovedCards(
      ['a', 'b', 'c', 'd'],
      1,
      new Set(['a', 'c', 'd']),
    );

    expect(pruned.kept).toEqual([0, 2, 3]);
    expect(pruned.index).toBe(1);
    expect(pruned.removed).toBe(1);
  });

  it('shifts the current position back when earlier cards are removed', () => {
    const pruned = pruneRemovedCards(['a', 'b', 'c'], 2, new Set(['b', 'c']));

    expect(pruned.kept).toEqual([1, 2]);
    expect(pruned.index).toBe(1);
    expect(pruned.removed).toBe(1);
  });

  it('clamps to the end when every remaining card is removed', () => {
    const pruned = pruneRemovedCards(['a', 'b', 'c'], 1, new Set(['a']));

    expect(pruned.kept).toEqual([0]);
    expect(pruned.index).toBe(1);
    expect(pruned.removed).toBe(2);
  });

  it('leaves the queue untouched when nothing was removed', () => {
    const pruned = pruneRemovedCards(
      ['a', 'b', 'c'],
      2,
      new Set(['a', 'b', 'c']),
    );

    expect(pruned.kept).toEqual([0, 1, 2]);
    expect(pruned.index).toBe(2);
    expect(pruned.removed).toBe(0);
  });
});
