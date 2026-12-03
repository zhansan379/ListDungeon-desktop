import type { LevelInfo } from './types';

export const MAX_LEVEL = 99;

/** 从 L 级升到 L+1 所需经验；满级返回 Infinity。 */
export function needXP(level: number): number {
  if (level >= MAX_LEVEL) return Number.POSITIVE_INFINITY;
  return 50 + 30 * (level - 1);
}

/** 达到某一等级所需的累计经验（从 Lv.1 的 0 开始）。 */
export function totalXPForLevel(level: number): number {
  const target = Math.min(Math.max(Math.floor(level), 1), MAX_LEVEL);
  let total = 0;
  for (let current = 1; current < target; current += 1) {
    total += needXP(current);
  }
  return total;
}

export function levelFromTotalXP(totalXP: number): LevelInfo {
  const total = Math.max(0, Math.floor(totalXP));
  let level = 1;
  let remaining = total;

  while (level < MAX_LEVEL) {
    const required = needXP(level);
    if (remaining < required) break;
    remaining -= required;
    level += 1;
  }

  if (level >= MAX_LEVEL) {
    return {
      level: MAX_LEVEL,
      currentLevelXP: 0,
      needXP: 0,
      totalValidXP: total,
      isMax: true,
    };
  }

  return {
    level,
    currentLevelXP: remaining,
    needXP: needXP(level),
    totalValidXP: total,
    isMax: false,
  };
}

/** 返回跨越的等级数，撤销时为负。 */
export function levelDelta(levelBefore: number, levelAfter: number): number {
  return levelAfter - levelBefore;
}
