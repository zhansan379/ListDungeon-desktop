import { t } from '@/i18n';
import { DAY_MS } from './time';

/**
 * 农历与节日。
 * 农历数据用 1900–2100 年的年月编码表（lunarInfo），只依赖纯 JS 与 UTC 日历，
 * 因此可以留在 core 层，不引用平台 API。
 */
const LUNAR_INFO: readonly number[] = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0,
  0x09ad0, 0x055d2, 0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540,
  0x0d6a0, 0x0ada2, 0x095b0, 0x14977, 0x04970, 0x0a4b0, 0x0b4b5, 0x06a50,
  0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, 0x06566, 0x0d4a0,
  0x0ea50, 0x16a95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2,
  0x0a950, 0x0b557, 0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573,
  0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, 0x0aea6, 0x0ab50, 0x04b60, 0x0aae4,
  0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, 0x096d0, 0x04dd5,
  0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46,
  0x0ab60, 0x09570, 0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58,
  0x05ac0, 0x0ab60, 0x096d5, 0x092e0, 0x0c960, 0x0d954, 0x0d4a0, 0x0da50,
  0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, 0x0a950, 0x0b4a0,
  0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260,
  0x0ea65, 0x0d530, 0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0,
  0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, 0x0b5a0, 0x056d0, 0x055b2, 0x049b0,
  0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, 0x14b63, 0x09370,
  0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06aa0, 0x1a6c4, 0x0aae0,
  0x092e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0,
  0x0a6d0, 0x055d4, 0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50,
  0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, 0x0b273, 0x06930, 0x07337, 0x06aa0,
  0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, 0x0e968, 0x0d520,
  0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
  0x0d520,
];

/** 农历 1900 年正月初一对应的公历日期。 */
const LUNAR_BASE = Date.UTC(1900, 0, 31);

export interface LunarDate {
  year: number;
  month: number;
  day: number;
  /** 是否闰月；闰月不重复过传统节日。 */
  leap: boolean;
}

function lunarInfo(year: number): number {
  return LUNAR_INFO[year - 1900] ?? 0;
}

function leapMonth(year: number): number {
  return lunarInfo(year) & 0xf;
}

function leapDays(year: number): number {
  if (!leapMonth(year)) return 0;
  return lunarInfo(year) & 0x10000 ? 30 : 29;
}

function monthDays(year: number, month: number): number {
  return lunarInfo(year) & (0x10000 >> month) ? 30 : 29;
}

function yearDays(year: number): number {
  let total = 348;
  for (let bit = 0x8000; bit > 0x8; bit >>= 1) {
    if (lunarInfo(year) & bit) total += 1;
  }
  return total + leapDays(year);
}

/** 公历 YYYY-MM-DD → 农历；超出 1900–2100 返回 null。 */
export function solarToLunar(date: string): LunarDate | null {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return null;

  let offset = Math.round(
    (Date.UTC(year, month - 1, day) - LUNAR_BASE) / DAY_MS,
  );
  if (offset < 0) return null;

  let lunarYear = 1900;
  let length = 0;
  for (; lunarYear < 2101 && offset > 0; lunarYear += 1) {
    length = yearDays(lunarYear);
    offset -= length;
  }
  if (offset < 0) {
    offset += length;
    lunarYear -= 1;
  }
  if (lunarYear > 2100) return null;

  const leap = leapMonth(lunarYear);
  let isLeap = false;
  let cursor = offset;
  let index = 1;
  let monthLength = 0;
  for (; index < 13 && cursor > 0; index += 1) {
    if (leap > 0 && index === leap + 1 && !isLeap) {
      index -= 1;
      isLeap = true;
      monthLength = leapDays(lunarYear);
    } else {
      monthLength = monthDays(lunarYear, index);
    }
    if (isLeap && index === leap + 1) isLeap = false;
    cursor -= monthLength;
  }
  if (cursor === 0 && leap > 0 && index === leap + 1) {
    if (isLeap) {
      isLeap = false;
    } else {
      isLeap = true;
      index -= 1;
    }
  }
  if (cursor < 0) {
    cursor += monthLength;
    index -= 1;
  }

  return {
    year: lunarYear,
    month: index,
    day: cursor + 1,
    leap: isLeap,
  };
}

const SOLAR_FESTIVALS: Record<string, string> = {
  '01-01': 'festivals.newYear',
  '02-14': 'festivals.valentine',
  '03-08': 'festivals.women',
  '03-12': 'festivals.arbor',
  '05-01': 'festivals.labor',
  '05-04': 'festivals.youth',
  '06-01': 'festivals.children',
  '07-01': 'festivals.party',
  '08-01': 'festivals.army',
  '09-10': 'festivals.teachers',
  '10-01': 'festivals.national',
  '12-24': 'festivals.christmasEve',
  '12-25': 'festivals.christmas',
};

const LUNAR_FESTIVALS: Record<string, string> = {
  '1-1': 'festivals.spring',
  '1-15': 'festivals.lantern',
  '2-2': 'festivals.dragonHead',
  '5-5': 'festivals.dragonBoat',
  '7-7': 'festivals.qixi',
  '7-15': 'festivals.ghost',
  '8-15': 'festivals.midAutumn',
  '9-9': 'festivals.doubleNinth',
  '12-8': 'festivals.laba',
  '12-23': 'festivals.littleNewYear',
};

/** 清明是节气也是节日，用 20/21 世纪的通式推算，误差在百年尺度内可接受。 */
function isQingming(year: number, month: number, day: number): boolean {
  if (month !== 4) return false;
  const offset = year % 100;
  const century = year < 2000 ? 5.59 : 4.81;
  return day === Math.floor(offset * 0.2422 + century) - Math.floor(offset / 4);
}

/** 日期对应的节日名称；一天可能有多个（如国庆 + 中秋），用「·」连接。 */
export function festivalOf(date: string): string | null {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return null;

  const names: string[] = [];
  const solar = SOLAR_FESTIVALS[date.slice(5)];
  if (solar) names.push(solar);

  const lunar = solarToLunar(date);
  if (lunar) {
    if (!lunar.leap) {
      const traditional = LUNAR_FESTIVALS[`${lunar.month}-${lunar.day}`];
      if (traditional) names.push(traditional);
      if (lunar.month === 12 && lunar.day === monthDays(lunar.year, 12)) {
        names.push('festivals.newYearEve');
      }
    }
  }
  if (isQingming(year, month, day)) names.push('festivals.qingming');

  return names.length > 0 ? names.map((key) => t(key)).join('·') : null;
}
