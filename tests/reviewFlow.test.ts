import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  getMemoryState,
  recordReview,
} from '../src/data/commands/skillCommands';
import { DAY, MINUTE, T0, ctxAt, openTestDb } from './helpers/testDb';

async function setup() {
  const { db } = await openTestDb();
  const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
  const card = await createCard(db, ctxAt(), {
    deckId: deck.id,
    front: '什么是间隔效应？',
    back: '分散复习比集中学习更容易形成长期记忆。',
  });
  return { db, deck, card };
}

describe('review → XP → memory state', () => {
  it('AC-02: 认识 gives 4 XP and Lv.1 with a multi-day interval', async () => {
    const { db, card } = await setup();

    const result = await recordReview(db, ctxAt(T0), {
      cardId: card.id,
      rating: 'good',
    });

    expect(result.eligible).toBe(true);
    expect(result.xp).toBe(4);
    expect(result.intervalDays).toBe(2);
    expect(result.dueAt).toBe(T0 + 2 * DAY);
    expect(result.level).toMatchObject({ level: 1, currentLevelXP: 4 });

    const state = await getMemoryState(db, card.id);
    expect(state).toMatchObject({
      review_count: 1,
      due_at: T0 + 2 * DAY,
      schedule_id: result.nextScheduleId,
      last_rating: 'good',
    });
    expect(state?.stability).toBeGreaterThan(0);
    expect(state?.difficulty).toBeGreaterThan(0);
    expect(state?.schedule_id).not.toBe(result.gradedScheduleId);
  });

  it('三档评分经验相同，但改变记忆状态', async () => {
    const { db, card } = await setup();

    const good = await recordReview(db, ctxAt(T0), {
      cardId: card.id,
      rating: 'good',
    });
    const hard = await recordReview(db, ctxAt(T0 + 1_000), {
      cardId: card.id,
      rating: 'hard',
    });
    const again = await recordReview(db, ctxAt(T0 + 2_000), {
      cardId: card.id,
      rating: 'again',
    });

    expect(good.xp).toBe(4);
    expect(hard.xp).toBe(0); // 提前复习不发经验
    expect(again.xp).toBe(0);
  });

  it('AC-03: 忘记同样获得 4 XP，10 分钟内重试不重复', async () => {
    const { db, card } = await setup();

    const first = await recordReview(db, ctxAt(T0), {
      cardId: card.id,
      rating: 'again',
    });
    expect(first.eligible).toBe(true);
    expect(first.xp).toBe(4);
    expect(first.intervalDays).toBe(0);
    expect(first.dueAt).toBe(T0 + 10 * MINUTE);
    expect(first.gradedScheduleId).toBe(first.nextScheduleId);

    const retry = await recordReview(db, ctxAt(T0 + 11 * MINUTE), {
      cardId: card.id,
      rating: 'again',
    });
    expect(retry.eligible).toBe(false);
    expect(retry.xp).toBe(0);
    expect(retry.gradedScheduleId).toBe(first.gradedScheduleId);

    const good = await recordReview(db, ctxAt(T0 + 22 * MINUTE), {
      cardId: card.id,
      rating: 'good',
    });
    expect(good.eligible).toBe(false);
    expect(good.xp).toBe(0);
    expect(good.intervalDays).toBe(1);

    const total = await db.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(4);
  });

  it('提前复习不发经验；新周期到期后仍可结算', async () => {
    const { db, card } = await setup();

    const first = await recordReview(db, ctxAt(T0), {
      cardId: card.id,
      rating: 'good',
    });
    expect(first.xp).toBe(4);

    const early = await recordReview(db, ctxAt(T0 + 60 * MINUTE), {
      cardId: card.id,
      rating: 'good',
    });
    expect(early.eligible).toBe(false);
    expect(early.xp).toBe(0);

    const onTime = await recordReview(db, ctxAt(early.dueAt + 1_000), {
      cardId: card.id,
      rating: 'good',
    });
    expect(onTime.eligible).toBe(true);
    expect(onTime.xp).toBe(4);

    const total = await db.read((tx) =>
      tx.get<{ total: number }>('SELECT SUM(xp) AS total FROM action_event'),
    );
    expect(total?.total).toBe(8);
  });
});
