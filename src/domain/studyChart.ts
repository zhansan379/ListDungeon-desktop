import { t } from '@/i18n';

export interface StudyDayPoint {
  localDate: string;
  /** 当天首次学习的卡片数 */
  newCount: number;
  /** 当天复习（非首次）的卡片数 */
  reviewCount: number;
  /** 尚未学习但已到期的卡片数；只有今天和未来有值 */
  forecastCount?: number;
}

export interface StudyChartBar {
  localDate: string;
  newCount: number;
  reviewCount: number;
  forecastCount: number;
  total: number;
  /** 相对最高单日的高度，0..100 */
  height: number;
  /** 堆叠段在柱内的占比，0..100 */
  newShare: number;
  reviewShare: number;
  forecastShare: number;
  today: boolean;
}

export interface StudyChartTick {
  label: string;
  today: boolean;
}

export interface StudyChartModel {
  bars: StudyChartBar[];
  maxTotal: number;
  midTotal: number;
  totalNew: number;
  totalReview: number;
  totalForecast: number;
  totalCards: number;
  /** 横坐标刻度；今天固定用「今天」 */
  ticks: StudyChartTick[];
  bestDate: string;
  bestTotal: number;
}

const TICK_COUNT = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

function serialOf(localDate: string): number {
  const [year = 1970, month = 1, day = 1] = localDate.split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

export function formatStudyDate(localDate: string): string {
  const [, month = '', day = ''] = localDate.split('-');
  if (!month || !day) return localDate;
  return `${Number(month)}/${Number(day)}`;
}

/** 今天附近用相对日期，较早/较远回退成 M/D。 */
export function formatStudyTick(localDate: string, today: string): string {
  if (!today) return formatStudyDate(localDate);
  const diff = serialOf(localDate) - serialOf(today);
  if (diff === 0) return t('common.today');
  if (diff === 1) return t('common.tomorrow');
  if (diff === 2) return t('common.dayAfterTomorrow');
  if (diff === -1) return t('common.yesterday');
  if (diff >= 3 && diff <= 7) return t('common.daysLater', { count: diff });
  if (diff <= -2 && diff >= -7) return t('common.daysAgo', { count: -diff });
  return formatStudyDate(localDate);
}

function buildTicks(
  points: readonly StudyDayPoint[],
  today: string,
): StudyChartTick[] {
  const count = points.length;
  if (count === 0) return [];

  const todayIndex = today
    ? points.findIndex((point) => point.localDate === today)
    : -1;
  const step = Math.max(1, Math.ceil(count / TICK_COUNT));
  const indices: number[] = [];
  for (let index = 0; index < count; index += step) indices.push(index);

  const last = count - 1;
  const previous = indices[indices.length - 1] ?? 0;
  if (previous !== last) {
    if (last - previous >= Math.max(2, Math.floor(step / 2)))
      indices.push(last);
    else indices[indices.length - 1] = last;
  }

  // 今天必须出现在横轴上，替换离它最近的非首尾刻度。
  if (todayIndex >= 0 && !indices.includes(todayIndex)) {
    let nearest = -1;
    let best = Number.POSITIVE_INFINITY;
    for (const index of indices) {
      if (index === 0 || index === last) continue;
      const distance = Math.abs(index - todayIndex);
      if (distance < best) {
        best = distance;
        nearest = index;
      }
    }
    if (nearest >= 0) indices[indices.indexOf(nearest)] = todayIndex;
    else indices.push(todayIndex);
    indices.sort((a, b) => a - b);
  }

  return indices.map((index) => ({
    label: formatStudyTick(points[index]?.localDate ?? '', today),
    today: index === todayIndex,
  }));
}

/**
 * 把每日学习卡片数整理成堆叠柱状图数据。
 * 柱高相对窗口内最高单日，段高相对当天总数；极小值给 4% 兜底，避免看不见。
 * 灰色预测段是「已到期但还没学」的卡片，和未来几天的到期量。
 */
export function buildStudyChart(
  points: readonly StudyDayPoint[],
  options: { today?: string } = {},
): StudyChartModel {
  const today = options.today ?? '';
  let maxTotal = 0;
  let totalNew = 0;
  let totalReview = 0;
  let totalForecast = 0;
  let bestDate = '';
  let bestTotal = 0;

  for (const point of points) {
    const newCount = Math.max(0, point.newCount);
    const reviewCount = Math.max(0, point.reviewCount);
    const forecastCount = Math.max(0, point.forecastCount ?? 0);
    const total = newCount + reviewCount + forecastCount;
    if (total > maxTotal) maxTotal = total;
    if (total > bestTotal) {
      bestTotal = total;
      bestDate = point.localDate;
    }
    totalNew += newCount;
    totalReview += reviewCount;
    totalForecast += forecastCount;
  }

  const scale = Math.max(1, maxTotal);
  const bars = points.map<StudyChartBar>((point) => {
    const newCount = Math.max(0, point.newCount);
    const reviewCount = Math.max(0, point.reviewCount);
    const forecastCount = Math.max(0, point.forecastCount ?? 0);
    const total = newCount + reviewCount + forecastCount;
    return {
      localDate: point.localDate,
      newCount,
      reviewCount,
      forecastCount,
      total,
      height: total > 0 ? Math.max(4, (total / scale) * 100) : 0,
      newShare: total > 0 ? (newCount / total) * 100 : 0,
      reviewShare: total > 0 ? (reviewCount / total) * 100 : 0,
      forecastShare: total > 0 ? (forecastCount / total) * 100 : 0,
      today: point.localDate === today,
    };
  });

  return {
    bars,
    maxTotal,
    midTotal: Math.round(maxTotal / 2),
    totalNew,
    totalReview,
    totalForecast,
    totalCards: totalNew + totalReview,
    ticks: buildTicks(points, today),
    bestDate,
    bestTotal,
  };
}
