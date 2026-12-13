import { localDate, shiftLocalDate } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import type { Difficulty } from '@/domain/types';
import { xpForDifficultyValue } from '@/domain/xp';
import { parseRepeatSpec } from '@/domain/repeat';
import { t } from '@/i18n';

export function difficultyOf(value: string): Difficulty {
  return value === 'easy' || value === 'hard' ? value : 'normal';
}

export function xpOfDifficulty(value: string): number {
  return xpForDifficultyValue(value);
}

export function formatDayLabel(epoch: number | null, now = Date.now()): string {
  if (epoch === null) return t('common.anytime');
  const tz = getTimeZone();
  const date = localDate(epoch, tz);
  const today = localDate(now, tz);
  if (date === today) return t('common.today');
  if (date === shiftLocalDate(today, 1)) return t('common.tomorrow');
  if (date === shiftLocalDate(today, -1)) return t('common.yesterday');
  if (date.slice(0, 4) === today.slice(0, 4)) return date.slice(5);
  return date;
}

export function formatDateTime(epoch: number): string {
  const date = new Date(epoch);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function formatClockText(epoch: number): string {
  const date = new Date(epoch);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 金额按元显示；很小的金额保留更多小数，避免总是 ¥0.00。 */
export function formatCny(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '¥0.00';
  if (value < 0.01) return `¥${value.toFixed(4)}`;
  return `¥${value.toFixed(2)}`;
}

/** token / 次数这类大数字用 k / M 缩写，面板里更好扫读。 */
export function formatCountCompact(value: number): string {
  const number = Number(value) || 0;
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(2)}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(1)}k`;
  return String(Math.round(number));
}

function weekdayShort(day: number): string {
  return t(`domain.calendarWeekday${day - 1}`);
}

export function repeatLabel(
  rule: string | null | undefined,
  anchorMs = Date.now(),
): string {
  if (!rule || rule === 'none') return '';
  if (rule === 'weekdays') return t('domain.repeatWeekdays');
  if (rule === 'yearly') return t('domain.repeatYearly');
  if (rule === 'custom') return t('domain.repeatCustom');
  const parsed = parseRepeatSpec(rule, anchorMs, getTimeZone());
  if (!parsed) return '';

  if (parsed.mode === 'range') {
    return `${parsed.start.slice(5)} → ${parsed.end.slice(5)}`;
  }
  if (parsed.mode === 'weekly') {
    const days = parsed.days
      .map((day) => weekdayShort(day))
      .filter(Boolean)
      .join(',');
    return days ? t('common.everyWeek', { days }) : t('domain.repeatWeekly');
  }
  if (parsed.mode === 'monthly') {
    return parsed.days.length
      ? t('common.everyMonth', { days: parsed.days.join(',') })
      : t('domain.repeatMonthly');
  }
  const mode = parsed.mode as string;
  return t(`domain.repeat${mode.charAt(0).toUpperCase()}${mode.slice(1)}`);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 同步流量：0 也要显示成 0 B，不能像数据大小那样显示成 —。 */
export function formatTrafficBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatCount(value: number): string {
  if (value < 10000) return String(value);
  const unit = value / 10000;
  return t('common.countWan', {
    value: unit >= 10 ? Math.round(unit) : unit.toFixed(1),
  });
}
