export const MAX_TASK_TAGS = 4;
export const MAX_TASK_TAG_LENGTH = 8;

/** 标签配色：只用于展示，不参与统计和经验。 */
export const TASK_TAG_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
] as const;
export type TaskTagColor = (typeof TASK_TAG_COLORS)[number];

export const TASK_TAG_COLOR_LABELS: Record<TaskTagColor, string> = {
  red: '红',
  orange: '橙',
  yellow: '黄',
  green: '绿',
  blue: '蓝',
  purple: '紫',
};

export function isTaskTagColor(value: unknown): value is TaskTagColor {
  return (
    typeof value === 'string' &&
    (TASK_TAG_COLORS as readonly string[]).includes(value)
  );
}

export function normalizeTaskTagName(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_TASK_TAG_LENGTH);
}

/** 没有手动配色时按名称稳定映射，保证同一标签在各窗口颜色一致。 */
export function autoTaskTagColor(name: string): TaskTagColor {
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 9973;
  }
  return TASK_TAG_COLORS[hash % TASK_TAG_COLORS.length] ?? 'green';
}

export function resolveTaskTagColor(
  name: string,
  raw: string | null | undefined,
): TaskTagColor {
  return isTaskTagColor(raw) ? raw : autoTaskTagColor(name);
}

/** 去掉空白、去重、限制数量和长度；标签只影响展示，不影响经验。 */
export function normalizeTaskTags(input: readonly string[]): string[] {
  const result: string[] = [];
  for (const raw of input) {
    const tag = normalizeTaskTagName(raw);
    if (!tag || result.includes(tag)) continue;
    result.push(tag);
    if (result.length >= MAX_TASK_TAGS) break;
  }
  return result;
}

export function parseTaskTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return normalizeTaskTags(parsed.map((item) => String(item)));
  } catch {
    return [];
  }
}

export function serializeTaskTags(tags: readonly string[]): string {
  return JSON.stringify(normalizeTaskTags(tags));
}
