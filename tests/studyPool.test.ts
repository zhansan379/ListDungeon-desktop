import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  getMemoryState,
  markCardKnown,
  recordReview,
  setCardStudyPool,
} from '../src/data/commands/skillCommands';
import {
  getReviewQueue,
  listNewCardCandidates,
} from '../src/data/services/reviewQueue';
import { listDeckSummaries } from '../src/data/services/skillService';
import { DAY, MINUTE, T0, ctxAt, openTestDb } from './helpers/testDb';

async function setup() {
  const { db } = await openTestDb();
  const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
  const card = await createCard(db, ctxAt(), {
    deckId: deck.id,
    front: 'carbon footprint',
    back: '碳足迹',
  });
  return { db, deck, card };
}

describe('学习卡池与标记熟识', () => {
  it('移出学习后不进入复习队列，重新加入后恢复', async () => {
    const { db, deck, card } = await setup();
    await recordReview(db, ctxAt(T0), { cardId: card.id, rating: 'again' });

    let queue = await getReviewQueue(db, {
      now: T0 + 11 * MINUTE,
      today: '2026-11-29',
      deckId: deck.id,
    });
    expect(queue).toHaveLength(1);

    await setCardStudyPool(db, ctxAt(), card.id, false);
    queue = await getReviewQueue(db, {
      now: T0 + 11 * MINUTE,
      today: '2026-11-29',
      deckId: deck.id,
    });
    expect(queue).toHaveLength(0);

    await setCardStudyPool(db, ctxAt(), card.id, true);
    queue = await getReviewQueue(db, {
      now: T0 + 11 * MINUTE,
      today: '2026-11-29',
      deckId: deck.id,
    });
    expect(queue).toHaveLength(1);
  });

  it('标记熟识排到 180 天后，不发 XP，也不写复习记录', async () => {
    const { db, card } = await setup();

    const result = await markCardKnown(db, ctxAt(T0), card.id);
    expect(result.intervalDays).toBe(180);
    expect(result.dueAt).toBe(T0 + 180 * DAY);

    const state = await getMemoryState(db, card.id);
    expect(state).toMatchObject({
      last_interval_days: 180,
      due_at: T0 + 180 * DAY,
      review_count: 0,
      last_rating: 'good',
      in_study_pool: 1,
    });

    const events = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM action_event'),
    );
    expect(events?.n).toBe(0);
    const reviews = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM review'),
    );
    expect(reviews?.n).toBe(0);

    const candidates = await listNewCardCandidates(db);
    expect(candidates).toHaveLength(0);

    const summaries = await listDeckSummaries(db, T0);
    expect(summaries[0]).toMatchObject({
      newCount: 0,
      dueCount: 0,
      masteredCount: 1,
      deckXP: 0,
    });
  });
});
