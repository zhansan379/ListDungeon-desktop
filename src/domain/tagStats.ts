import { parseTaskTags } from './taskMeta';

export interface TagCount {
  tag: string;
  count: number;
}

export interface TaskTagSummary {
  /** 标签 -> 任务数；一个任务有多个标签时会分别计数 */
  counts: Map<string, number>;
  /** 没有任何标签的任务数 */
  untagged: number;
}

/** 一次遍历同时得到标签计数和无标签任务数。 */
export function summarizeTaskTags(
  tasks: readonly { tags: string | null }[],
): TaskTagSummary {
  const counts = new Map<string, number>();
  let untagged = 0;

  for (const task of tasks) {
    const tags = parseTaskTags(task.tags);
    if (tags.length === 0) {
      untagged += 1;
      continue;
    }
    for (const tag of tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  return { counts, untagged };
}

/** 标签计数按次数降序、同次数按名称排序；多处展示共用同一顺序。 */
export function sortTagCounts(counts: ReadonlyMap<string, number>): TagCount[] {
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort(
      (a, b) =>
        b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0),
    );
}

export function countTaskTags(
  tasks: readonly { tags: string | null }[],
): TagCount[] {
  return sortTagCounts(summarizeTaskTags(tasks).counts);
}
