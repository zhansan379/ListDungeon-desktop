import { describe, expect, it } from 'vitest';
import { filterCards, type FilterableCard } from '../src/utils/cardFilter';

const items: FilterableCard[] = [
  {
    card: {
      front: '什么是间隔效应？',
      back: '分散复习更容易形成长期记忆。',
      is_favorite: 0,
    },
    state: {
      review_count: 0,
      due_at: null,
      last_interval_days: 0,
      last_rating: null,
    },
  },
  {
    card: {
      front: '什么是主动回忆？',
      back: '先提取，再查看答案。',
      is_favorite: 1,
    },
    state: {
      review_count: 2,
      due_at: 1_000,
      last_interval_days: 1,
      last_rating: 'again',
    },
  },
  {
    card: {
      front: '什么是交错练习？',
      back: '混合不同类型的问题。',
      is_favorite: 0,
    },
    state: {
      review_count: 5,
      due_at: 5_000,
      last_interval_days: 30,
      last_rating: 'good',
    },
  },
];

describe('filterCards', () => {
  it('searches front and back case-insensitively', () => {
    expect(
      filterCards(items, { query: '分散', filter: 'all', now: 2_000 }),
    ).toHaveLength(1);
    expect(
      filterCards(items, { query: '查看答案', filter: 'all', now: 2_000 }),
    ).toHaveLength(1);
  });

  it('filters by new / due / weak / mastered', () => {
    expect(filterCards(items, { filter: 'new', now: 2_000 })).toHaveLength(1);
    expect(filterCards(items, { filter: 'due', now: 2_000 })).toHaveLength(1);
    expect(filterCards(items, { filter: 'weak', now: 2_000 })).toHaveLength(1);
    expect(filterCards(items, { filter: 'mastered', now: 2_000 })).toHaveLength(
      1,
    );
    expect(filterCards(items, { filter: 'favorite', now: 2_000 })).toHaveLength(
      1,
    );
  });

  it('returns all items for an empty query and all filter', () => {
    expect(
      filterCards(items, { query: '  ', filter: 'all', now: 2_000 }),
    ).toHaveLength(3);
  });
});
