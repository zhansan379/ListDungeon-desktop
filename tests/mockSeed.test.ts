import { describe, expect, it } from 'vitest';
import { MOCK_ENABLED } from '../src/mock/config';
import { maybeSeedMockData } from '../src/mock/seed';
import { listDeckSummaries } from '../src/data/services/skillService';
import { T0, openTestDb } from './helpers/testDb';

describe('mock seed', () => {
  it.skipIf(!MOCK_ENABLED)(
    'writes tasks and a flashcard study deck',
    async () => {
      const { db } = await openTestDb();
      await maybeSeedMockData(db);

      const tasks = await db.read((tx) =>
        tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM task'),
      );
      expect(Number(tasks?.n ?? 0)).toBeGreaterThan(0);

      const noteGroups = await db.read((tx) =>
        tx.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM note_group WHERE id LIKE 'mock-%'",
        ),
      );
      expect(Number(noteGroups?.n ?? 0)).toBeGreaterThan(0);
      const notes = await db.read((tx) =>
        tx.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM note WHERE id LIKE 'mock-%'",
        ),
      );
      expect(Number(notes?.n ?? 0)).toBeGreaterThan(0);

      // 独立的 Mock 闪卡牌组给成长页柱状图提供历史与预测数据。
      expect((await listDeckSummaries(db, T0)).length).toBeGreaterThan(0);
      const cards = await db.read((tx) =>
        tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM card'),
      );
      expect(Number(cards?.n ?? 0)).toBeGreaterThan(0);

      const reviews = await db.read((tx) =>
        tx.get<{ n: number; new_cards: number }>(
          `SELECT COUNT(*) AS n,
                COUNT(DISTINCT CASE
                  WHEN m.first_review_local_date = r.local_date THEN r.card_id
                END) AS new_cards
         FROM review r
         JOIN memory_state m ON m.card_id = r.card_id
         WHERE r.card_id LIKE 'mock-%'`,
        ),
      );
      expect(Number(reviews?.n ?? 0)).toBeGreaterThan(0);
      expect(Number(reviews?.new_cards ?? 0)).toBeGreaterThan(0);

      const due = await db.read((tx) =>
        tx.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM memory_state
         WHERE card_id LIKE 'mock-%' AND due_at IS NOT NULL`,
        ),
      );
      expect(Number(due?.n ?? 0)).toBeGreaterThan(0);
    },
  );
});
