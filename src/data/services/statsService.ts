import { buildDailyStats, streakFromDates } from '../../domain/stats';
import { levelFromTotalXP } from '../../domain/level';
import type { DailyStat, EventType } from '../../domain/types';
import type { RawSql } from '../driver';
import type { ActionEventRow, DailyStatRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';

export interface DailyStatEvent {
  type: string;
  xp: number;
  localDate: string;
  reversesEventId?: string | null;
}

async function ensureDailyRow(tx: RawSql, localDate: string): Promise<void> {
  await tx.exec(
    `INSERT OR IGNORE INTO daily_stat
       (local_date, task_count, review_count, focus_count, xp_gained, level_up_count, active_flag)
     VALUES (?, 0, 0, 0, 0, 0, 0)`,
    [localDate],
  );
}

/**
 * 新事件总是追加在事件流末尾，可以只改当天那一行，避免每次完成任务/复习
 * 都全表重扫 action_event。撤销事件会把原事件的计数减回去，等级跨越仍记在
 * 原事件日期上，口径与 buildDailyStats 一致。
 */
export async function applyEventToDailyStats(
  tx: RawSql,
  event: DailyStatEvent,
  beforeXP: number,
): Promise<void> {
  await ensureDailyRow(tx, event.localDate);
  await tx.exec(
    'UPDATE daily_stat SET xp_gained = xp_gained + ? WHERE local_date = ?',
    [event.xp, event.localDate],
  );

  let levelDate = event.localDate;
  if (event.reversesEventId) {
    const original = await tx.get<{ type: string; local_date: string }>(
      'SELECT type, local_date FROM action_event WHERE event_id = ?',
      [event.reversesEventId],
    );
    if (original) {
      levelDate = original.local_date;
      if (original.type === 'task_completed') {
        await tx.exec(
          `UPDATE daily_stat
           SET task_count = MAX(0, task_count - 1)
           WHERE local_date = ?`,
          [original.local_date],
        );
      } else if (original.type === 'review_recorded') {
        await tx.exec(
          `UPDATE daily_stat
           SET review_count = MAX(0, review_count - 1)
           WHERE local_date = ?`,
          [original.local_date],
        );
      } else if (original.type === 'focus_completed') {
        await tx.exec(
          `UPDATE daily_stat
           SET focus_count = MAX(0, focus_count - 1)
           WHERE local_date = ?`,
          [original.local_date],
        );
      }
    }
  } else if (event.type === 'task_completed') {
    await tx.exec(
      'UPDATE daily_stat SET task_count = task_count + 1 WHERE local_date = ?',
      [event.localDate],
    );
  } else if (event.type === 'review_recorded') {
    await tx.exec(
      'UPDATE daily_stat SET review_count = review_count + 1 WHERE local_date = ?',
      [event.localDate],
    );
  } else if (event.type === 'focus_completed') {
    await tx.exec(
      'UPDATE daily_stat SET focus_count = focus_count + 1 WHERE local_date = ?',
      [event.localDate],
    );
  }

  const delta =
    levelFromTotalXP(beforeXP + event.xp).level -
    levelFromTotalXP(beforeXP).level;
  if (delta !== 0) {
    await ensureDailyRow(tx, levelDate);
    await tx.exec(
      `UPDATE daily_stat
       SET level_up_count = MAX(0, level_up_count + ?)
       WHERE local_date = ?`,
      [delta, levelDate],
    );
  }

  await tx.exec(
    `UPDATE daily_stat
     SET active_flag = CASE
       WHEN task_count > 0 OR review_count > 0 OR focus_count > 0 THEN 1 ELSE 0 END
     WHERE local_date IN (?, ?)`,
    [event.localDate, levelDate],
  );
}

/**
 * 由事件流整表重算每日统计。
 * 只在导入/恢复、Mock 数据等批量写入时使用；日常命令走 applyEventToDailyStats。
 */
export async function rebuildDailyStats(tx: RawSql): Promise<void> {
  const rows = await tx.all<ActionEventRow>(
    'SELECT * FROM action_event ORDER BY occurred_at ASC, event_id ASC',
  );

  const stats = buildDailyStats(
    rows.map((row) => ({
      eventId: row.event_id,
      type: row.type as EventType,
      xp: row.xp,
      localDate: row.local_date,
      reversesEventId: row.reverses_event_id,
    })),
  );

  await tx.exec('DELETE FROM daily_stat');
  for (const stat of stats) {
    await tx.exec(
      `INSERT INTO daily_stat(local_date, task_count, review_count, focus_count, xp_gained, level_up_count, active_flag)
       VALUES (?,?,?,?,?,?,?)`,
      [
        stat.localDate,
        stat.taskCount,
        stat.reviewCount,
        stat.focusCount,
        stat.xpGained,
        stat.levelUpCount,
        stat.active ? 1 : 0,
      ],
    );
  }
}

export async function readDailyStats(
  db: AppDatabase,
  fromDate: string,
  toDate: string,
): Promise<DailyStat[]> {
  return db.read(async (tx) => {
    const rows = await tx.all<DailyStatRow>(
      `SELECT * FROM daily_stat WHERE local_date >= ? AND local_date <= ? ORDER BY local_date ASC`,
      [fromDate, toDate],
    );
    return rows.map((row) => ({
      localDate: row.local_date,
      taskCount: row.task_count,
      reviewCount: row.review_count,
      focusCount: row.focus_count,
      xpGained: row.xp_gained,
      levelUpCount: row.level_up_count,
      active: row.active_flag === 1,
    }));
  });
}

export async function readStreak(
  db: AppDatabase,
  today: string,
): Promise<number> {
  return db.read(async (tx) => {
    const rows = await tx.all<{ local_date: string }>(
      'SELECT local_date FROM daily_stat WHERE active_flag = 1 ORDER BY local_date ASC',
    );
    return streakFromDates(
      rows.map((row) => row.local_date),
      today,
    );
  });
}

export async function readTodaySummary(
  db: AppDatabase,
  localDate: string,
): Promise<DailyStat> {
  return db.read(async (tx) => {
    const row = await tx.get<DailyStatRow>(
      'SELECT * FROM daily_stat WHERE local_date = ?',
      [localDate],
    );
    return {
      localDate,
      taskCount: row?.task_count ?? 0,
      reviewCount: row?.review_count ?? 0,
      focusCount: row?.focus_count ?? 0,
      xpGained: row?.xp_gained ?? 0,
      levelUpCount: row?.level_up_count ?? 0,
      active: (row?.active_flag ?? 0) === 1,
    };
  });
}
