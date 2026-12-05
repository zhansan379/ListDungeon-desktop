import { t } from '@/i18n';
import { shiftLocalDate } from './time';
import type { DailyStat } from './types';

/** 周一 → 周日，和日历列顺序一致。 */
export const CALENDAR_WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

/** 当前语言下的周一 → 周日短名。 */
export function calendarWeekdays(): string[] {
  return Array.from({ length: 7 }, (_, index) =>
    t(`domain.calendarWeekday${index}`),
  );
}

export interface CalendarCell {
  localDate: string;
  xpGained: number;
  taskCount: number;
  reviewCount: number;
  /** 0 = 无经验，1..4 递增 */
  level: number;
}

export interface CalendarWeek {
  key: string;
  /** 该周包含某月 1 号时给出「N月」标签，否则为空串。 */
  monthLabel: string;
  /** 周一 → 周日；范围外补 null（渲染成透明格）。 */
  cells: Array<CalendarCell | null>;
}

export interface ActivityCalendar {
  from: string;
  today: string;
  weeks: CalendarWeek[];
  activeDays: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function serialOf(localDate: string): number {
  const [year = 1970, month = 1, day = 1] = localDate.split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

/** 0 = 周一 … 6 = 周日 */
export function weekdayIndex(localDate: string): number {
  return (serialOf(localDate) + 3) % 7;
}

/** 每日经验映射到 5 档颜色：0 / 1-19 / 20-39 / 40-79 / 80+ */
export function xpLevel(xp: number): number {
  if (xp <= 0) return 0;
  if (xp < 20) return 1;
  if (xp < 40) return 2;
  if (xp < 80) return 3;
  return 4;
}

/** 最近 n 个自然月的第一天；今天 2026-12-02、n=3 → 2026-10-01。 */
export function monthsAgoStart(today: string, months: number): string {
  const [year = 1970, month = 1] = today.split('-').map(Number);
  const index = year * 12 + (month - 1) - (Math.max(1, months) - 1);
  const y = Math.floor(index / 12);
  const m = ((index % 12) + 12) % 12;
  return `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

export function buildActivityCalendar(
  days: readonly DailyStat[],
  options: { today: string; months?: number },
): ActivityCalendar {
  const today = options.today;
  const from = monthsAgoStart(today, options.months ?? 3);

  const byDate = new Map<string, DailyStat>();
  for (const day of days) byDate.set(day.localDate, day);

  const firstCell = shiftLocalDate(from, -weekdayIndex(from));
  const span = serialOf(today) - serialOf(firstCell) + 1;
  const weekCount = Math.max(1, Math.ceil(span / 7));

  const weeks: CalendarWeek[] = [];
  let activeDays = 0;

  for (let week = 0; week < weekCount; week += 1) {
    const cells: Array<CalendarCell | null> = [];
    let monthLabel = '';
    let key = '';

    for (let offset = 0; offset < 7; offset += 1) {
      const date = shiftLocalDate(firstCell, week * 7 + offset);
      if (offset === 0) key = date;
      if (date < from || date > today) {
        cells.push(null);
        continue;
      }

      if (date.endsWith('-01')) {
        monthLabel = t('domain.monthShort', {
          month: Number(date.slice(5, 7)),
        });
      }

      const stat = byDate.get(date);
      if (stat?.active) activeDays += 1;
      cells.push({
        localDate: date,
        xpGained: stat?.xpGained ?? 0,
        taskCount: stat?.taskCount ?? 0,
        reviewCount: stat?.reviewCount ?? 0,
        level: xpLevel(stat?.xpGained ?? 0),
      });
    }

    weeks.push({ key, monthLabel, cells });
  }

  return { from, today, weeks, activeDays };
}
