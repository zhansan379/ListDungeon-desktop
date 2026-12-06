/**
 * 列表刷新时尽量复用旧行对象。
 *
 * Vue 只在对象引用变化时更新组件；外部（例如 AI 接口）只改了一行时，
 * 其余行保持原引用就能跳过大片重渲染，列表越大差异越明显。
 */
export function reuseUnchangedRows<T extends { id: string }>(
  next: readonly T[],
  prev: T[],
  equals: (a: T, b: T) => boolean,
): T[] {
  if (prev.length === 0) return next.length === 0 ? prev : next.slice();

  const byId = new Map(prev.map((row) => [row.id, row]));
  let changed = next.length !== prev.length;
  const merged: T[] = [];

  for (let index = 0; index < next.length; index += 1) {
    const row = next[index] as T;
    const old = byId.get(row.id);
    if (old && equals(old, row)) {
      merged.push(old);
      if (old !== prev[index]) changed = true;
      continue;
    }
    merged.push(row);
    changed = true;
  }

  // 内容和顺序都没变时直接把旧数组还回去，连带跳过依赖它的 computed。
  return changed ? merged : prev;
}

/** 行对象（含嵌套子任务）的逐字段比较，数字/字符串/布尔/null 都按严格相等。 */
export function sameRowValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => sameRowValue(item, b[index]));
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;

  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every(
    (key) => key in right && sameRowValue(left[key], right[key]),
  );
}
