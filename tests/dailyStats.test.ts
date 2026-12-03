import { describe, expect, it } from 'vitest';
import {
  completeTask,
  createTask,
  undoTaskComplete,
} from '../src/data/commands/taskCommands';
import {
  createCard,
  createDeck,
  recordReview,
} from '../src/data/commands/skillCommands';
import { buildDailyStats } from '../src/domain/stats';
import type { EventType } from '../src/domain/types';
import type { ActionEventRow, DailyStatRow } from '../src/data/rows';
import type { AppDatabase } from '../src/data/sqlite/appDatabase';
import { ctxAt, openTestDb, T0, DAY } from './helpers/testDb';

/** 把增量写出的 daily_stat 和「按事件流全量重算」的结果逐行对比。 */
async function compareWithFullRebuild(db: AppDatabase) {
  const rows = await db.read((tx) =>
    tx.all<DailyStatRow>('SELECT * FROM daily_stat ORDER BY local_date ASC'),
  );
  const events = await db.read((tx) =>
    tx.all<ActionEventRow>(
      'SELECT * FROM action_event ORDER BY occurred_at ASC, event_id ASC',
    ),
  );
  const expected = buildDailyStats(
    events.map((event) => ({
      eventId: event.event_id,
      type: event.type as EventType,
      xp: event.xp,
      localDate: event.local_date,
      reversesEventId: event.reverses_event_id,
    })),
  );
  return {
    actual: rows.map((row) => ({
      localDate: row.local_date,
      taskCount: row.task_count,
      reviewCount: row.review_count,
      focusCount: row.focus_count,
      xpGained: row.xp_gained,
      levelUpCount: row.level_up_count,
      active: row.active_flag === 1,
    })),
    expected,
  };
}

describe('daily_stat incremental updates', () => {
  it('matches a full rebuild after a cross-day undo and a level rollback', async () => {
    const { db } = await openTestDb();
    const first = await createTask(db, ctxAt(T0), { title: 'A' });
    const second = await createTask(db, ctxAt(T0), { title: 'B' });
    const third = await createTask(db, ctxAt(T0), { title: 'C' });

    await completeTask(db, ctxAt(T0), { taskId: first.id });
    await completeTask(db, ctxAt(T0 + 1_000), { taskId: second.id });
    await completeTask(db, ctxAt(T0 + 2_000), { taskId: third.id });
    // 60 XP 已经跨到 Lv.2；隔天撤销一个，等级回退到 Lv.1
    await undoTaskComplete(db, ctxAt(T0 + DAY), { taskId: third.id });

    const { actual, expected } = await compareWithFullRebuild(db);
    expect(actual).toEqual(expected);

    const day1 = actual[0];
    expect(day1?.taskCount).toBe(2);
    // 撤销事件的经验记在撤销当天，原完成日的 xp 不回滚
    expect(day1?.xpGained).toBe(60);
    expect(day1?.levelUpCount).toBe(0);
    expect(day1?.active).toBe(true);

    const day2 = actual[1];
    expect(day2?.xpGained).toBe(-20);
    expect(day2?.taskCount).toBe(0);
    expect(day2?.active).toBe(false);
  });

  it('matches a full rebuild after reviews, including an early review', async () => {
    const { db } = await openTestDb();
    const deck = await createDeck(db, ctxAt(T0), { name: '英语词汇' });
    const card = await createCard(db, ctxAt(T0), {
      deckId: deck.id,
      front: 'Q',
      back: 'A',
    });

    await recordReview(db, ctxAt(T0), { cardId: card.id, rating: 'good' });
    // 未到期复习不发 XP，也不应该增加 review_count
    await recordReview(db, ctxAt(T0 + 1_000), {
      cardId: card.id,
      rating: 'good',
    });

    const { actual, expected } = await compareWithFullRebuild(db);
    expect(actual).toEqual(expected);
    expect(actual[0]?.reviewCount).toBe(1);
    expect(actual[0]?.xpGained).toBe(4);
  });
});
