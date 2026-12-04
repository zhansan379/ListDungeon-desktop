import { t } from '@/i18n';

export interface DueState {
  review_count: number;
  due_at: number | null;
}

export function formatDueLabel(state: DueState, now: number): string {
  if (state.review_count === 0) return t('skill.cardFormat.newCard');
  if (state.due_at === null) return t('skill.cardFormat.unscheduled');

  const diff = state.due_at - now;
  if (diff <= 0) return t('skill.cardFormat.due');

  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) return t('skill.cardFormat.inMinutes', { count: minutes });

  const hours = Math.ceil(diff / 3_600_000);
  if (hours < 24) return t('skill.cardFormat.inHours', { count: hours });

  const days = Math.ceil(diff / 86_400_000);
  return days <= 1
    ? t('skill.cardFormat.tomorrow')
    : t('skill.cardFormat.inDays', { count: days });
}

/** 评分标签的唯一来源：复习结算、卡片详情、复习按钮都读这一份。 */
export function ratingLabel(rating: 'again' | 'hard' | 'good'): string {
  return t(`review.${rating}`);
}

export function formatRating(value: string | null): string {
  if (value === 'good' || value === 'hard' || value === 'again') {
    return ratingLabel(value);
  }
  return t('skill.cardFormat.unreviewed');
}

/** 卡片记忆状态在列表/详情里的到期文案，统一入口，避免各处拼 DueState。 */
export function dueLabelOf(
  state: { review_count: number; due_at: number | null },
  now = Date.now(),
): string {
  return formatDueLabel(
    { review_count: state.review_count, due_at: state.due_at },
    now,
  );
}
