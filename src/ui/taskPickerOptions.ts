import { t } from '@/i18n';

/** 提醒快捷项，和移动端编辑器保持同一组文案与默认时间。 */
export type ReminderQuickKey =
  'none' | '10m' | '30m' | '1h' | 'tomorrow' | 'custom';

export interface QuickOption<K extends string> {
  key: K;
  label: string;
  meta?: string;
}

/** 文案随语言切换，调用方（computed）每次渲染都会重新取。 */
export function reminderQuickOptions(): QuickOption<ReminderQuickKey>[] {
  return [
    { key: 'none', label: t('quest.editor.notRemind') },
    { key: '10m', label: t('quest.editor.in10Min') },
    { key: '30m', label: t('quest.editor.in30Min') },
    { key: '1h', label: t('quest.editor.in1Hour') },
    { key: 'tomorrow', label: t('quest.editor.tomorrow9') },
    { key: 'custom', label: t('quest.editor.pickDateTime') },
  ];
}

export type DueQuickKey = 'today' | 'tomorrow' | 'nextWeek';

export function dueQuickOptions(): QuickOption<DueQuickKey>[] {
  return [
    { key: 'today', label: t('quest.editor.today') },
    { key: 'tomorrow', label: t('quest.editor.tomorrow') },
    {
      key: 'nextWeek',
      label: t('quest.editor.nextWeek'),
      meta: t('quest.editor.weekday1'),
    },
  ];
}

/** 编辑器只提供移动端在用的四种重复方式；weekdays/yearly 仍能解析历史数据。 */
export type RepeatModeOptionKey = 'none' | 'daily' | 'weekly' | 'monthly';

export function repeatModeOptions(): QuickOption<RepeatModeOptionKey>[] {
  return [
    { key: 'none', label: t('domain.repeatNone') },
    { key: 'daily', label: t('domain.repeatDaily') },
    { key: 'weekly', label: t('domain.repeatWeekly') },
    { key: 'monthly', label: t('domain.repeatMonthly') },
  ];
}

export interface WeekdayOption {
  /** 周一=1 … 周日=7，和 domain/repeat 的编号一致。 */
  value: number;
  label: string;
  /** 无障碍全称，如「周一」/「Mon」。 */
  fullLabel: string;
}

export function weekdayOptions(): WeekdayOption[] {
  return Array.from({ length: 7 }, (_, index) => {
    const value = index + 1;
    return {
      value,
      label: t(`domain.monthWeekday${value === 7 ? 0 : value}`),
      fullLabel: t(`quest.editor.weekday${value === 7 ? 0 : value}`),
    };
  });
}

export const MONTH_DAY_OPTIONS = Array.from(
  { length: 31 },
  (_, index) => index + 1,
);
