import { describe, expect, it } from 'vitest';
import {
  countTaskTags,
  sortTagCounts,
  summarizeTaskTags,
} from '../src/domain/tagStats';

describe('task tag stats', () => {
  it('counts tags across tasks and tracks untagged tasks', () => {
    const summary = summarizeTaskTags([
      { tags: '["学习","工作"]' },
      { tags: '["学习"]' },
      { tags: '[]' },
      { tags: null },
    ]);

    expect(summary.counts.get('学习')).toBe(2);
    expect(summary.counts.get('工作')).toBe(1);
    expect(summary.untagged).toBe(2);
  });

  it('orders by count desc then tag name', () => {
    const counts = new Map([
      ['b', 2],
      ['a', 2],
      ['c', 3],
    ]);

    expect(sortTagCounts(counts)).toEqual([
      { tag: 'c', count: 3 },
      { tag: 'a', count: 2 },
      { tag: 'b', count: 2 },
    ]);
  });

  it('returns an empty list when there are no tags', () => {
    expect(countTaskTags([{ tags: '[]' }])).toEqual([]);
  });
});
