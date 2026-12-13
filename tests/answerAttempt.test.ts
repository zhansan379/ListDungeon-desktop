import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAnswerAttempts,
  listAnswerAttempts,
  recordAnswerAttempt,
} from '../src/data/services/answerAttemptService';
import { readGrowth } from '../src/data/services/growthService';
import { openTestDb, T0, TZ } from './helpers/testDb';
import { localDate } from '../src/domain/time';

const analysis = {
  verdict: { tone: 'good' as const, line: '结构清楚' },
  rewrite: '我会先讲结论，再补例子。',
};

describe('answer attempts', () => {
  let store = new Map<string, string>();

  beforeEach(() => {
    store = new Map();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, String(value)),
        removeItem: (key: string) => store.delete(key),
      },
    });
  });

  it('records a spoken attempt and feeds growth stats', async () => {
    const { db } = await openTestDb();
    await recordAnswerAttempt(db, {
      cardId: 'card-1',
      question: '什么是幂等？',
      answer: '同一个请求执行多次结果一样。',
      analysis,
      asrSource: 'local-stream',
      tz: TZ,
      now: T0,
    });
    await recordAnswerAttempt(db, {
      cardId: 'card-2',
      question: '什么是事务？',
      answer: '一组操作要么全成要么全败。',
      analysis,
      asrSource: 'manual',
      tz: TZ,
      now: T0 + 24 * 60 * 60 * 1000,
    });

    const rows = await listAnswerAttempts(db);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.card_id).toBe('card-2');
    expect(rows[0]?.asr_source).toBe('manual');
    expect(rows[0]?.local_date).toBe('2026-11-30');

    const today = localDate(T0 + 24 * 60 * 60 * 1000, TZ);
    const growth = await readGrowth(db, { today });
    expect(growth.practice.total).toBe(2);
    expect(growth.practice.last30).toBe(2);
    expect(growth.practice.cards).toBe(2);
    expect(growth.practice.avgChars).toBeGreaterThan(0);
    expect(growth.practice.streak).toBe(2);
    expect(growth.practice.bestStreak).toBe(2);

    await clearAnswerAttempts(db);
    expect(await listAnswerAttempts(db)).toHaveLength(0);
  });

  it('ignores empty answers', async () => {
    const { db } = await openTestDb();
    await recordAnswerAttempt(db, {
      cardId: 'card-1',
      question: 'Q',
      answer: '   ',
      analysis,
      asrSource: 'manual',
      tz: TZ,
      now: T0,
    });
    expect(await listAnswerAttempts(db)).toHaveLength(0);
  });
});
