import type { Difficulty } from './types';

export const TASK_XP: Record<Difficulty, number> = {
  easy: 10,
  normal: 20,
  hard: 40,
};

/** 所有有效复习周期统一 4 XP，与认识/模糊/忘记无关。 */
export const REVIEW_XP = 4;

export function xpForTask(difficulty: Difficulty): number {
  return TASK_XP[difficulty];
}

/** 处理数据库里的字符串难度，未知值按标准任务。 */
export function xpForDifficultyValue(value: string): number {
  return xpForTask(value === 'easy' || value === 'hard' ? value : 'normal');
}

export function xpForReview(): number {
  return REVIEW_XP;
}
