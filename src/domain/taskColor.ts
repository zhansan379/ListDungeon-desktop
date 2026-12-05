/** 任务色：创建时随机选一个，之后固定，用于日历里区分任务（与四象限无关）。 */
export const TASK_COLOR_IDS = [
  'c1',
  'c2',
  'c3',
  'c4',
  'c5',
  'c6',
  'c7',
  'c8',
] as const;

export type TaskColor = (typeof TASK_COLOR_IDS)[number];

export function isTaskColor(value: unknown): value is TaskColor {
  return (
    typeof value === 'string' &&
    (TASK_COLOR_IDS as readonly string[]).includes(value)
  );
}

/** 创建任务时随机挑一个颜色。 */
export function randomTaskColor(): TaskColor {
  const index = Math.floor(Math.random() * TASK_COLOR_IDS.length);
  return TASK_COLOR_IDS[index] ?? 'c1';
}

/**
 * 读取任务色：旧数据或导入数据没有 color 时，按任务 id 稳定映射，
 * 保证同一任务每次展示颜色一致。
 */
export function taskColorOf(
  color: string | null | undefined,
  seed: string,
): TaskColor {
  if (isTaskColor(color)) return color;
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 9973;
  }
  return TASK_COLOR_IDS[hash % TASK_COLOR_IDS.length] ?? 'c1';
}
