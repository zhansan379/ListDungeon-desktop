import { REPEAT_LABELS, type RepeatMode } from '@/domain/repeat';

/** 提醒快捷项，和移动端编辑器保持同一组文案与默认时间。 */
export type ReminderQuickKey =
  'none' | '10m' | '30m' | '1h' | 'tomorrow' | 'custom';

export interface QuickOption<K extends string> {
  key: K;
  label: string;
  meta?: string;
}

export const REMINDER_QUICK_OPTIONS: QuickOption<ReminderQuickKey>[] = [
  { key: 'none', label: '不提醒' },
  { key: '10m', label: '10 分钟后' },
  { key: '30m', label: '半小时后' },
  { key: '1h', label: '一小时后' },
  { key: 'tomorrow', label: '明天 09:00' },
  { key: 'custom', label: '选择日期和时间' },
];

export type DueQuickKey = 'today' | 'tomorrow' | 'nextWeek';

export const DUE_QUICK_OPTIONS: QuickOption<DueQuickKey>[] = [
  { key: 'today', label: '今天' },
  { key: 'tomorrow', label: '明天' },
  { key: 'nextWeek', label: '下周', meta: '周一' },
];

/** 编辑器只提供移动端在用的五种重复方式；weekdays/yearly 仍能解析历史数据。 */
export const REPEAT_MODE_OPTIONS: QuickOption<RepeatMode>[] = (
  ['none', 'daily', 'weekly', 'monthly', 'range'] as const
).map((key) => ({ key, label: REPEAT_LABELS[key] }));

/** 周一=1 … 周日=7，和 domain/repeat 的编号一致。 */
export const WEEKDAY_OPTIONS = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 7, label: '日' },
];

export const MONTH_DAY_OPTIONS = Array.from(
  { length: 31 },
  (_, index) => index + 1,
);
