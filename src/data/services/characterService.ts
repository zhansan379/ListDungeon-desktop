import { levelFromTotalXP } from '../../domain/level';
import { streakFromDates } from '../../domain/stats';
import type { DailyStat, LevelInfo } from '../../domain/types';
import { totalXP } from '../commands/common';
import type { DailyStatRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';

export interface CharacterSnapshot {
  level: LevelInfo;
  today: DailyStat;
  streak: number;
}

export function emptyCharacter(today: string): CharacterSnapshot {
  return {
    level: levelFromTotalXP(0),
    today: {
      localDate: today,
      taskCount: 0,
      reviewCount: 0,
      focusCount: 0,
      xpGained: 0,
      levelUpCount: 0,
      active: false,
    },
    streak: 0,
  };
}

/** 一次事务内读取角色、今日统计和连续行动，避免多次加锁。 */
export async function readCharacter(
  db: AppDatabase,
  today: string,
): Promise<CharacterSnapshot> {
  return db.read(async (tx) => {
    const total = await totalXP(tx);
    const daily = await tx.get<DailyStatRow>(
      'SELECT * FROM daily_stat WHERE local_date = ?',
      [today],
    );
    const active = await tx.all<{ local_date: string }>(
      'SELECT local_date FROM daily_stat WHERE active_flag = 1 ORDER BY local_date ASC',
    );

    return {
      level: levelFromTotalXP(total),
      today: {
        localDate: today,
        taskCount: daily?.task_count ?? 0,
        reviewCount: daily?.review_count ?? 0,
        focusCount: daily?.focus_count ?? 0,
        xpGained: daily?.xp_gained ?? 0,
        levelUpCount: daily?.level_up_count ?? 0,
        active: (daily?.active_flag ?? 0) === 1,
      },
      streak: streakFromDates(
        active.map((row) => row.local_date),
        today,
      ),
    };
  });
}
