import { describe, expect, it } from 'vitest';
import { BUILTIN_CATEGORIES, BUILTIN_DECKS } from '../src/data/builtinDecks';

describe('builtin deck catalog', () => {
  it('keeps every deck inside a known category and subcategory', () => {
    for (const deck of BUILTIN_DECKS) {
      const category = BUILTIN_CATEGORIES.find(
        (item) => item.key === deck.category,
      );
      expect(category, deck.name).toBeTruthy();
      expect(
        category?.subs.some((sub) => sub.key === deck.subcategory),
        deck.name,
      ).toBe(true);
      expect(deck.cards.length).toBeGreaterThan(0);
      for (const card of deck.cards) {
        expect(card.front.trim()).not.toBe('');
        expect(card.back.trim()).not.toBe('');
      }
    }
  });

  it('ships the MySQL interview deck grouped into 8 chapters', () => {
    const deck = BUILTIN_DECKS.find(
      (item) => item.id === 'builtin-xiaolin-mysql',
    );
    expect(deck).toBeTruthy();
    expect(deck?.cards).toHaveLength(115);
    const chapters = new Set(deck?.cards.map((card) => card.chapter));
    expect(chapters.size).toBe(8);
    expect(chapters.has(undefined)).toBe(false);
  });

  it('ships every xiaolin interview page as an interview deck', () => {
    const decks = BUILTIN_DECKS.filter((item) =>
      item.id.startsWith('builtin-xiaolin-'),
    );
    expect(decks).toHaveLength(23);
    expect(decks.reduce((total, item) => total + item.cards.length, 0)).toBe(
      1657,
    );
    for (const deck of decks) {
      expect(deck.category).not.toBe('all');
      expect(deck.description.length).toBeGreaterThan(0);
    }
  });
});
