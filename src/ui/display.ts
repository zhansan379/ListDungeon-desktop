import { localDate, shiftLocalDate } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import type { Difficulty } from '@/domain/types';
import { xpForDifficultyValue } from '@/domain/xp';
import { parseRepeatSpec, REPEAT_LABELS } from '@/domain/repeat';

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  easy: '轻松',
  normal: '标准',
  hard: '困难',
};

export function difficultyOf(value: string): Difficulty {
  return value === 'easy' || value === 'hard' ? value : 'normal';
}

export function xpOfDifficulty(value: string): number {
  return xpForDifficultyValue(value);
}

export function formatDayLabel(epoch: number | null, now = Date.now()): string {
  if (epoch === null) return '随时';
  const tz = getTimeZone();
  const date = localDate(epoch, tz);
  const today = localDate(now, tz);
  if (date === today) return '今天';
  if (date === shiftLocalDate(today, 1)) return '明天';
  if (date === shiftLocalDate(today, -1)) return '昨天';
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

const WEEKDAY_SUMMARY = ['一', '二', '三', '四', '五', '六', '日'];

export function repeatLabel(
  rule: string | null | undefined,
  anchorMs = Date.now(),
): string {
  if (!rule || rule === 'none') return '';
  if (rule === 'weekdays') return '工作日';
  if (rule === 'yearly') return '每年';
  if (rule === 'custom') return '自定义';
  const parsed = parseRepeatSpec(rule, anchorMs, getTimeZone());
  if (!parsed) return '';

  if (parsed.mode === 'range') {
    return `${parsed.start.slice(5)} → ${parsed.end.slice(5)}`;
  }
  if (parsed.mode === 'weekly') {
    const days = parsed.days
      .map((day) => WEEKDAY_SUMMARY[day - 1])
      .filter(Boolean)
      .join(',');
    return days ? `每周${days}` : '每周';
  }
  if (parsed.mode === 'monthly') {
    return parsed.days.length ? `每月${parsed.days.join(',')}号` : '每月';
  }
  return REPEAT_LABELS[parsed.mode as keyof typeof REPEAT_LABELS] ?? '循环';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatCount(value: number): string {
  if (value < 10000) return String(value);
  const unit = value / 10000;
  return `${unit >= 10 ? Math.round(unit) : unit.toFixed(1)} 万`;
}
