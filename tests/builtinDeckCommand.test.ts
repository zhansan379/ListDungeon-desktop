import { describe, expect, it } from 'vitest';
import { BUILTIN_DECKS } from '../src/data/builtinDecks';
import { createDeckFromBuiltin } from '../src/data/commands/skillCommands';
import { openTestDb, ctxAt } from './helpers/testDb';

describe('builtin deck with chapters', () => {
  it('creates chapters in order and attaches every card', async () => {
    const item = BUILTIN_DECKS.find(
      (deck) => deck.id === 'builtin-xiaolin-mysql',
    );
    expect(item).toBeTruthy();
    if (!item) return;

    const { db } = await openTestDb('dev-builtin');
    const deck = await createDeckFromBuiltin(db, ctxAt(), item);

    expect(deck.name).toBe('MySQL 面试题');
    expect(deck.builtin_id).toBe('builtin-xiaolin-mysql');

    const chapters = await db.read((tx) =>
      tx.all<{ id: string; name: string; sort_order: number }>(
        'SELECT id, name, sort_order FROM deck WHERE parent_id = ? ORDER BY sort_order ASC',
        [deck.id],
      ),
    );
    expect(chapters.map((chapter) => chapter.name)).toEqual([
      'SQL基础',
      '存储引擎',
      '索引',
      '事务',
      '锁',
      '日志',
      '性能调优',
      '架构',
    ]);

    const cards = await db.read((tx) =>
      tx.all<{ chapter_id: string | null; sort_order: number }>(
        'SELECT chapter_id, sort_order FROM card WHERE deck_id = ? AND deleted_at IS NULL',
        [deck.id],
      ),
    );
    expect(cards).toHaveLength(115);
    expect(cards.every((card) => card.chapter_id !== null)).toBe(true);

    const counts = chapters.map(
      (chapter) =>
        cards.filter((card) => card.chapter_id === chapter.id).length,
    );
    expect(counts).toEqual([21, 6, 36, 16, 8, 15, 7, 6]);

    for (const chapter of chapters) {
      const orders = cards
        .filter((card) => card.chapter_id === chapter.id)
        .map((card) => card.sort_order)
        .sort((a, b) => a - b);
      expect(orders[0]).toBe(0);
      expect(orders.at(-1)).toBe(orders.length - 1);
    }

    const states = await db.read((tx) =>
      tx.all<{ in_study_pool: number }>(
        'SELECT in_study_pool FROM memory_state WHERE card_id IN (SELECT id FROM card WHERE deck_id = ?)',
        [deck.id],
      ),
    );
    expect(states).toHaveLength(115);
    // 内置卡片默认不进学习卡池，由用户按章节挑选
    expect(states.every((state) => state.in_study_pool === 0)).toBe(true);
  });
});
