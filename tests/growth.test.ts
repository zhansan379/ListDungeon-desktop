import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  deleteDeck,
  recordReview,
} from '../src/data/commands/skillCommands';
import {
  completeTask,
  createTask,
  undoTaskComplete,
} from '../src/data/commands/taskCommands';
import { readGrowth } from '../src/data/services/growthService';
import { DAY, T0, ctxAt, openTestDb } from './helpers/testDb';

describe('readGrowth', () => {
  it('returns an empty 30-day series for a new user', async () => {
    const { db } = await openTestDb();
    const growth = await readGrowth(db, {
      today: '2026-11-29',
      days: 30,
    });

    expect(growth.level).toMatchObject({ level: 1, totalValidXP: 0 });
    expect(growth.activeDays).toBe(0);
    expect(growth.streak).toBe(0);
    expect(growth.totalTasks).toBe(0);
    expect(growth.totalReviews).toBe(0);
    expect(growth.bestStreak).toBe(0);
    expect(growth.today).toMatchObject({ taskCount: 0, reviewCount: 0 });
    expect(growth.source).toEqual({ task: 0, review: 0, focus: 0, other: 0 });
    expect(growth.mastery).toEqual([0, 0, 0, 0, 0, 0]);
    expect(growth.days).toHaveLength(30);
    expect(growth.days.every((day) => !day.active)).toBe(true);
    // 没有历史学习记录时从今天开始，并保留未来 7 天预测窗口（含今天）。
    expect(growth.study).toHaveLength(7);
    expect(growth.study[0]?.localDate).toBe('2026-11-29');
    expect(growth.study.every((day) => day.newCount === 0)).toBe(true);
    expect(growth.study.every((day) => day.reviewCount === 0)).toBe(true);
    expect(growth.study.every((day) => day.forecastCount === 0)).toBe(true);
    expect(growth.memoryStabilities).toEqual([]);
  });

  it('aggregates level, sources, mastery and due counts', async () => {
    const { db } = await openTestDb();

    const first = await createTask(db, ctxAt(), { title: '提交周报' });
    const second = await createTask(db, ctxAt(), { title: '整理评审意见' });
    const third = await createTask(db, ctxAt(), { title: '回复邮件' });

    await completeTask(db, ctxAt(T0 + 1_000), { taskId: first.id });
    await completeTask(db, ctxAt(T0 + 2_000), { taskId: second.id });
    await completeTask(db, ctxAt(T0 + 3_000), { taskId: third.id });

    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const card = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: '什么是间隔效应？',
      back: '分散复习更容易形成长期记忆。',
    });
    await recordReview(db, ctxAt(T0 + 4_000), {
      cardId: card.id,
      rating: 'good',
    });

    const growth = await readGrowth(db, {
      today: '2026-11-29',
      days: 30,
    });

    expect(growth.level).toMatchObject({
      level: 2,
      currentLevelXP: 14,
      needXP: 80,
      totalValidXP: 64,
    });
    expect(growth.today).toMatchObject({
      taskCount: 3,
      reviewCount: 1,
      xpGained: 64,
      levelUpCount: 1,
      active: true,
    });
    expect(growth.activeDays).toBe(1);
    expect(growth.streak).toBe(1);
    expect(growth.totalTasks).toBe(3);
    expect(growth.totalReviews).toBe(1);
    expect(growth.bestStreak).toBe(1);
    expect(growth.source).toEqual({ task: 60, review: 4, focus: 0, other: 0 });
    expect(growth.mastery[1]).toBe(1);
    expect(growth.days).toHaveLength(30);
    expect(growth.days[29]).toMatchObject({
      localDate: '2026-11-29',
      active: true,
      xpGained: 64,
    });
    expect(growth.study[0]).toMatchObject({
      localDate: '2026-11-29',
      newCount: 1,
      reviewCount: 0,
      forecastCount: 0,
    });
    expect(growth.memoryStabilities).toHaveLength(1);
    expect(growth.memoryStabilities[0]).toBeGreaterThan(0);
  });

  it('ignores cards from deleted decks in mastery and stability', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const card = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: '什么是间隔效应？',
      back: '分散复习更容易形成长期记忆。',
    });
    await recordReview(db, ctxAt(T0), { cardId: card.id, rating: 'good' });

    let growth = await readGrowth(db, {
      today: '2026-11-29',
      days: 30,
    });
    expect(growth.mastery[1]).toBe(1);
    expect(growth.memoryStabilities).toHaveLength(1);

    await deleteDeck(db, ctxAt(T0 + 2_000), deck.id);

    growth = await readGrowth(db, {
      today: '2026-11-29',
      days: 30,
    });
    expect(growth.mastery).toEqual([0, 0, 0, 0, 0, 0]);
    expect(growth.memoryStabilities).toEqual([]);
  });

  it('separates first-time cards from reviews by day', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const first = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: 'alpha',
      back: 'A',
    });
    const second = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: 'beta',
      back: 'B',
    });

    await recordReview(db, ctxAt(T0), { cardId: first.id, rating: 'good' });
    await recordReview(db, ctxAt(T0 + 1_000), {
      cardId: second.id,
      rating: 'good',
    });

    let growth = await readGrowth(db, {
      today: '2026-11-29',
      days: 30,
    });
    expect(
      growth.study.find((day) => day.localDate === '2026-11-29'),
    ).toMatchObject({
      newCount: 2,
      reviewCount: 0,
    });

    await db.write((tx) =>
      tx.exec('UPDATE memory_state SET due_at = ? WHERE card_id = ?', [
        T0,
        first.id,
      ]),
    );
    await recordReview(db, ctxAt(T0 + DAY), {
      cardId: first.id,
      rating: 'good',
    });

    growth = await readGrowth(db, {
      today: '2026-11-30',
      days: 30,
    });
    expect(
      growth.study.find((day) => day.localDate === '2026-11-29'),
    ).toMatchObject({
      newCount: 2,
      reviewCount: 0,
    });
    expect(
      growth.study.find((day) => day.localDate === '2026-11-30'),
    ).toMatchObject({
      newCount: 0,
      reviewCount: 1,
    });
    expect(growth.study[0]?.localDate).toBe('2026-11-29');
  });

  it('forecasts pending and future due cards in the study window', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(), { name: '英语词汇' });
    const card = await createCard(db, ctxAt(), {
      deckId: deck.id,
      front: 'gamma',
      back: 'C',
    });
    await recordReview(db, ctxAt(T0), { cardId: card.id, rating: 'good' });

    const futureDue = T0 + 3 * DAY;
    await db.write((tx) =>
      tx.exec('UPDATE memory_state SET due_at = ? WHERE card_id = ?', [
        futureDue,
        card.id,
      ]),
    );

    const growth = await readGrowth(db, {
      today: '2026-11-29',
      days: 30,
      tz: 'Asia/Shanghai',
    });

    const today = growth.study.find((day) => day.localDate === '2026-11-29');
    expect(today).toMatchObject({
      newCount: 1,
      reviewCount: 0,
      forecastCount: 0,
    });

    const forecast = growth.study.find((day) => day.localDate === '2026-12-02');
    expect(forecast).toMatchObject({
      newCount: 0,
      reviewCount: 0,
      forecastCount: 1,
    });
    expect(growth.study[growth.study.length - 1]?.localDate).toBe('2026-12-05');

    // 逾期卡算进今天的待学，而不是消失。
    await db.write((tx) =>
      tx.exec('UPDATE memory_state SET due_at = ? WHERE card_id = ?', [
        T0 - DAY,
        card.id,
      ]),
    );
    const overdue = await readGrowth(db, {
      today: '2026-11-29',
      days: 30,
      tz: 'Asia/Shanghai',
    });
    expect(
      overdue.study.find((day) => day.localDate === '2026-11-29'),
    ).toMatchObject({ forecastCount: 1 });
  });

  it('reflects undo in level and source totals', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '晚间跑步' });

    await completeTask(db, ctxAt(T0), { taskId: task.id });
    await undoTaskComplete(db, ctxAt(T0 + 1_000), { occurrenceId: task.id });

    const growth = await readGrowth(db, {
      today: '2026-11-29',
      days: 30,
    });

    expect(growth.level.totalValidXP).toBe(0);
    expect(growth.source).toEqual({ task: 0, review: 0, focus: 0, other: 0 });
    expect(growth.activeDays).toBe(0);
    expect(growth.bestStreak).toBe(0);
    expect(growth.totalTasks).toBe(0);
    expect(growth.streak).toBe(0);
    expect(growth.today.active).toBe(false);
  });
});
