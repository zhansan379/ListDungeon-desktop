import { t } from '@/i18n';
import { shiftLocalDate } from './time';

/** 周日起始，与历史档案日历的列顺序一致。 */
export const MONTH_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 当前语言下的周日起始短名。 */
export function monthWeekdays(): string[] {
  return Array.from({ length: 7 }, (_, index) =>
    t(`domain.monthWeekday${index}`),
  );
}

export interface MonthCell {
  date: string;
  day: number;
  inMonth: boolean;
}

export interface MonthGrid {
  month: string;
  label: string;
  weeks: MonthCell[][];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function serialOf(date: string): number {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

/** '2026-12-02' → '2026-12' */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** '2026-12' → '2026年12月' / '12/2026' */
export function monthLabel(month: string): string {
  const [year = 1970, value = 1] = month.split('-').map(Number);
  return t('domain.monthTitle', { year, month: value });
}

/** 按自然月前后移动，跨年也能正确进位。 */
export function shiftMonth(month: string, delta: number): string {
  const [year = 1970, value = 1] = month.split('-').map(Number);
  const index = year * 12 + (value - 1) + delta;
  const y = Math.floor(index / 12);
  const m = ((index % 12) + 12) % 12;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** 生成整月网格；首尾用相邻月份补齐，方便画满一周。 */
export function buildMonthGrid(month: string): MonthGrid {
  const first = `${month}-01`;
  // 1970-01-01 是周四，周日起始时偏移 4。
  const leading = (serialOf(first) + 4) % 7;
  const [year = 1970, value = 1] = month.split('-').map(Number);
  const days = new Date(Date.UTC(year, value, 0)).getUTCDate();
  const weekCount = Math.ceil((leading + days) / 7);

  const weeks: MonthCell[][] = [];
  let cursor = shiftLocalDate(first, -leading);
  for (let week = 0; week < weekCount; week += 1) {
    const cells: MonthCell[] = [];
    for (let column = 0; column < 7; column += 1) {
      cells.push({
        date: cursor,
        day: Number(cursor.slice(8, 10)),
        inMonth: cursor.slice(0, 7) === month,
      });
      cursor = shiftLocalDate(cursor, 1);
    }
    weeks.push(cells);
  }

  return { month, label: monthLabel(month), weeks };
}
