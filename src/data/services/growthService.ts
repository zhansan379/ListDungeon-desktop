import { levelFromTotalXP } from '../../domain/level';
import { streakFromDates } from '../../domain/stats';
import {
  DAY_MS,
  DEFAULT_TZ,
  localDate,
  localDateToEpochInZone,
  shiftLocalDate,
} from '../../domain/time';
import type { DailyStat, LevelInfo } from '../../domain/types';
import { totalXP } from '../commands/common';
import type { DailyStatRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';

export interface StudyDay {
  localDate: string;
  /** 当天首次学习的卡片数 */
  newCount: number;
  /** 当天复习（非首次）的卡片数 */
  reviewCount: number;
  /** 已到期但还没学的卡片数；今天含逾期，未来为预测 */
  forecastCount: number;
}

/** 柱状图向未来预测的天数（含今天）。 */
export const STUDY_FORECAST_DAYS = 7;

export interface GrowthSnapshot {
  level: LevelInfo;
  today: DailyStat;
  streak: number;
  activeDays: number;
  totalUpgrades: number;
  dueToday: number;
  dueNext7: number;
  source: { task: number; review: number; focus: number; other: number };
  /** 下标即技能等级 0..5 */
  mastery: number[];
  days: DailyStat[];
  /** 闪卡学习柱状图窗口，按卡片去重 */
  study: StudyDay[];
  /** 已学卡片的记忆稳定性样本，用于个人遗忘曲线 */
  memoryStabilities: number[];
}

function emptyStat(localDate: string): DailyStat {
  return {
    localDate,
    taskCount: 0,
    reviewCount: 0,
    focusCount: 0,
    xpGained: 0,
    levelUpCount: 0,
    active: false,
  };
}

export async function readGrowth(
  db: AppDatabase,
  options: {
    today: string;
    now: number;
    days?: number;
    studyDays?: number;
    tz?: string;
  },
): Promise<GrowthSnapshot> {
  const days = options.days ?? 30;
  const start = shiftLocalDate(options.today, -(days - 1));
  const studyDays = Math.max(1, options.studyDays ?? 30);
  const studyStart = shiftLocalDate(options.today, -(studyDays - 1));
  const tz = options.tz ?? DEFAULT_TZ;
  const forecastEndDate = shiftLocalDate(options.today, STUDY_FORECAST_DAYS);

  return db.read(async (tx) => {
    const total = await totalXP(tx);
    const dailyRows = await tx.all<DailyStatRow>(
      `SELECT * FROM daily_stat
       WHERE local_date >= ? AND local_date <= ?
       ORDER BY local_date ASC`,
      [start, options.today],
    );
    const activeRows = await tx.all<{ local_date: string }>(
      'SELECT local_date FROM daily_stat WHERE active_flag = 1 ORDER BY local_date ASC',
    );
    const activeDays = await tx.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM daily_stat WHERE active_flag = 1',
    );
    const upgrades = await tx.get<{ n: number }>(
      'SELECT COALESCE(SUM(level_up_count), 0) AS n FROM daily_stat',
    );
    const sources = await tx.all<{ source_type: string; xp: number }>(
      `SELECT source_type, COALESCE(SUM(xp), 0) AS xp
       FROM action_event GROUP BY source_type`,
    );
    const masteryRows = await tx.all<{ bucket: number; n: number }>(
      `SELECT
         CASE
           WHEN review_count = 0 AND due_at IS NULL THEN 0
           WHEN last_interval_days < 3 THEN 1
           WHEN last_interval_days < 7 THEN 2
           WHEN last_interval_days < 14 THEN 3
           WHEN last_interval_days < 30 THEN 4
           ELSE 5
         END AS bucket,
         COUNT(*) AS n
       FROM memory_state
       WHERE in_study_pool = 1
       GROUP BY bucket`,
    );
    const stabilityRows = await tx.all<{
      stability: number | null;
      last_interval_days: number | null;
    }>(
      `SELECT m.stability AS stability,
              m.last_interval_days AS last_interval_days
       FROM memory_state m
       JOIN card c ON c.id = m.card_id
       WHERE c.deleted_at IS NULL
         AND m.in_study_pool = 1
         AND m.review_count > 0`,
    );
    const memoryStabilities = stabilityRows
      .map(
        (row) => Number(row.stability) || Number(row.last_interval_days) || 0,
      )
      .filter((value) => value > 0);

    const studyRows = await tx.all<{
      local_date: string;
      total_cards: number;
      new_cards: number;
    }>(
      `SELECT r.local_date AS local_date,
              COUNT(DISTINCT r.card_id) AS total_cards,
              COUNT(DISTINCT CASE
                WHEN m.first_review_local_date = r.local_date THEN r.card_id
              END) AS new_cards
       FROM review r
       LEFT JOIN memory_state m ON m.card_id = r.card_id
       WHERE r.local_date >= ? AND r.local_date <= ?
       GROUP BY r.local_date`,
      [studyStart, options.today],
    );
    const forecastEnd = localDateToEpochInZone(forecastEndDate, tz);
    const dueRows = await tx.all<{ due_at: number }>(
      `SELECT m.due_at AS due_at
       FROM memory_state m
       JOIN card c ON c.id = m.card_id
       WHERE c.deleted_at IS NULL
         AND m.in_study_pool = 1
         AND m.due_at IS NOT NULL
         AND m.due_at < ?`,
      [forecastEnd],
    );
    const forecastByDate = new Map<string, number>();
    for (const row of dueRows) {
      const dueAt = Number(row.due_at);
      if (!Number.isFinite(dueAt)) continue;
      const date = localDate(dueAt, tz);
      // 逾期的卡一律算到今天的「待学」里。
      const key = date < options.today ? options.today : date;
      if (key >= forecastEndDate) continue;
      forecastByDate.set(key, (forecastByDate.get(key) ?? 0) + 1);
    }

    const due = await tx.get<{ due_now: number; due_7: number }>(
      `SELECT
         (SELECT COUNT(*) FROM memory_state
            WHERE due_at IS NOT NULL AND due_at <= ?) AS due_now,
         (SELECT COUNT(*) FROM memory_state
            WHERE due_at IS NOT NULL AND due_at <= ?) AS due_7`,
      [options.now, options.now + 7 * DAY_MS],
    );

    const byDate = new Map<string, DailyStat>();
    for (const row of dailyRows) {
      byDate.set(row.local_date, {
        localDate: row.local_date,
        taskCount: row.task_count,
        reviewCount: row.review_count,
        focusCount: row.focus_count,
        xpGained: row.xp_gained,
        levelUpCount: row.level_up_count,
        active: row.active_flag === 1,
      });
    }

    const series: DailyStat[] = [];
    for (let index = 0; index < days; index += 1) {
      const date = shiftLocalDate(start, index);
      series.push(byDate.get(date) ?? emptyStat(date));
    }

    const studyByDate = new Map<
      string,
      { newCount: number; reviewCount: number }
    >();
    for (const row of studyRows) {
      const totalCards = Math.max(0, Number(row.total_cards) || 0);
      const newCount = Math.min(
        totalCards,
        Math.max(0, Number(row.new_cards) || 0),
      );
      studyByDate.set(row.local_date, {
        newCount,
        reviewCount: totalCards - newCount,
      });
    }

    const study: StudyDay[] = [];
    for (let index = 0; index < studyDays; index += 1) {
      const date = shiftLocalDate(studyStart, index);
      const learned = studyByDate.get(date);
      study.push({
        localDate: date,
        newCount: learned?.newCount ?? 0,
        reviewCount: learned?.reviewCount ?? 0,
        forecastCount: forecastByDate.get(date) ?? 0,
      });
    }
    for (let offset = 1; offset < STUDY_FORECAST_DAYS; offset += 1) {
      const date = shiftLocalDate(options.today, offset);
      study.push({
        localDate: date,
        newCount: 0,
        reviewCount: 0,
        forecastCount: forecastByDate.get(date) ?? 0,
      });
    }

    // 左边没有数据的日子不占位置：从第一个有学习记录的日子开始；
    // 如果窗口内完全没有记录，就从今天开始（仍然展示待学预测）。
    const firstActive = study.findIndex(
      (day) =>
        day.localDate === options.today ||
        day.newCount + day.reviewCount + day.forecastCount > 0,
    );
    const studyWindow = firstActive > 0 ? study.slice(firstActive) : study;

    const source = { task: 0, review: 0, focus: 0, other: 0 };
    for (const row of sources) {
      const xp = Number(row.xp) || 0;
      if (row.source_type === 'task') source.task += xp;
      else if (row.source_type === 'review') source.review += xp;
      else if (row.source_type === 'focus') source.focus += xp;
      else source.other += xp;
    }

    const mastery = [0, 0, 0, 0, 0, 0];
    for (const row of masteryRows) {
      const bucket = Math.min(5, Math.max(0, Number(row.bucket)));
      mastery[bucket] = (mastery[bucket] ?? 0) + Number(row.n);
    }

    return {
      level: levelFromTotalXP(total),
      today: byDate.get(options.today) ?? emptyStat(options.today),
      streak: streakFromDates(
        activeRows.map((row) => row.local_date),
        options.today,
      ),
      activeDays: Number(activeDays?.n ?? 0),
      totalUpgrades: Number(upgrades?.n ?? 0),
      dueToday: Number(due?.due_now ?? 0),
      dueNext7: Number(due?.due_7 ?? 0),
      source,
      mastery,
      days: series,
      study: studyWindow,
      memoryStabilities,
    };
  });
}
