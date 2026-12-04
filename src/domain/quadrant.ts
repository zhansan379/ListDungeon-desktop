/**
 * 四象限法则（艾森豪威尔矩阵）。
 * 象限只是任务的整理维度，不参与经验、统计或复习调度。
 */

export type Quadrant = 'q1' | 'q2' | 'q3' | 'q4';

export interface QuadrantMeta {
  key: Quadrant;
  /** 完整名称 */
  label: string;
  /** 矩阵格子里的动作建议 */
  action: string;
}

export const QUADRANTS: readonly QuadrantMeta[] = [
  { key: 'q1', label: '重要且紧急', action: '立即做' },
  { key: 'q2', label: '重要不紧急', action: '计划做' },
  { key: 'q3', label: '不重要但紧急', action: '快速处理' },
  { key: 'q4', label: '不重要不紧急', action: '有空再做' },
];

const QUADRANT_KEYS = new Set<string>(QUADRANTS.map((item) => item.key));

export function isQuadrant(value: unknown): value is Quadrant {
  return typeof value === 'string' && QUADRANT_KEYS.has(value);
}

/** 把数据库里的任意字符串收敛成合法象限；空值或脏数据归为未分类。 */
export function parseQuadrant(
  value: string | null | undefined,
): Quadrant | null {
  return isQuadrant(value) ? value : null;
}

export function quadrantMeta(
  value: Quadrant | null | undefined,
): QuadrantMeta | null {
  if (!value) return null;
  return QUADRANTS.find((item) => item.key === value) ?? null;
}

/** 列表筛选用的象限键；unclassified 收留空值和脏数据。 */
export type QuadrantFilter = Quadrant | 'unclassified';

export function matchesQuadrantFilter(
  task: { quadrant: string | null },
  filter: QuadrantFilter,
): boolean {
  const value = parseQuadrant(task.quadrant);
  return filter === 'unclassified' ? value === null : value === filter;
}

export interface QuadrantSummary {
  counts: Record<Quadrant, number>;
  unclassified: number;
}

/** 一次遍历得到各象限任务数，供悬浮窗和切换器的筛选栏共用。 */
export function summarizeQuadrants(
  tasks: readonly { quadrant: string | null }[],
): QuadrantSummary {
  const counts: Record<Quadrant, number> = { q1: 0, q2: 0, q3: 0, q4: 0 };
  let unclassified = 0;

  for (const task of tasks) {
    const value = parseQuadrant(task.quadrant);
    if (value) counts[value] += 1;
    else unclassified += 1;
  }

  return { counts, unclassified };
}

export interface QuadrantGroup<T> {
  /** null = 未分类 */
  key: Quadrant | null;
  meta: QuadrantMeta | null;
  tasks: T[];
}

/** 按 q1 → q4 → 未分类排序，空组也保留，方便矩阵稳定显示。 */
export function groupByQuadrant<T extends { quadrant: string | null }>(
  tasks: readonly T[],
): Array<QuadrantGroup<T>> {
  const buckets = new Map<Quadrant | null, T[]>([
    ['q1', []],
    ['q2', []],
    ['q3', []],
    ['q4', []],
    [null, []],
  ]);

  for (const task of tasks) {
    const key = parseQuadrant(task.quadrant);
    buckets.get(key)?.push(task);
  }

  return [
    ...QUADRANTS.map((meta) => ({
      key: meta.key,
      meta,
      tasks: buckets.get(meta.key) ?? [],
    })),
    { key: null, meta: null, tasks: buckets.get(null) ?? [] },
  ];
}
