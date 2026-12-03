export interface DueState {
  review_count: number;
  due_at: number | null;
}

export function formatDueLabel(state: DueState, now: number): string {
  if (state.review_count === 0) return '新卡';
  if (state.due_at === null) return '未安排';

  const diff = state.due_at - now;
  if (diff <= 0) return '已到期';

  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) return `${minutes} 分钟后`;

  const hours = Math.ceil(diff / 3_600_000);
  if (hours < 24) return `${hours} 小时后`;

  const days = Math.ceil(diff / 86_400_000);
  return days <= 1 ? '明天' : `${days} 天后`;
}

/** 评分标签的唯一来源：复习结算、卡片详情、复习按钮都读这一份。 */
export const RATING_LABELS = {
  again: '忘记',
  hard: '模糊',
  good: '认识',
} as const;

export function formatRating(value: string | null): string {
  if (value === 'good' || value === 'hard' || value === 'again') {
    return RATING_LABELS[value];
  }
  return '未复习';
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
