export const MAX_TASK_TAGS = 4;
export const MAX_TASK_TAG_LENGTH = 8;

/** 去掉空白、去重、限制数量和长度；标签只影响展示，不影响经验。 */
export function normalizeTaskTags(input: readonly string[]): string[] {
  const result: string[] = [];
  for (const raw of input) {
    const tag = String(raw ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, MAX_TASK_TAG_LENGTH);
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
