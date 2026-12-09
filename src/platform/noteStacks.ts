import { storage } from '@/platform/storage';

/** 自由画布上折叠起来的一叠便签；只保存成员和卡片落点。 */
export interface NoteCanvasStack {
  id: string;
  noteIds: string[];
  x: number;
  y: number;
  /** 自定义名称；留空时用首条便签的摘要。 */
  name?: string;
}

const STACK_KEY = 'listdungeon.noteCanvasStacks';

/**
 * 折叠堆是画布视图状态，不是便签数据：只放本机，不写库、不进同步。
 * 展开后便签仍回到原来的画布位置。
 */
export function readNoteCanvasStacks(): Record<string, NoteCanvasStack[]> {
  const raw = storage.get(STACK_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, NoteCanvasStack[]> = {};
    for (const [lane, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!Array.isArray(value)) continue;
      const stacks: NoteCanvasStack[] = [];
      for (const item of value) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Partial<NoteCanvasStack>;
        if (typeof row.id !== 'string' || !Array.isArray(row.noteIds)) continue;
        const noteIds = row.noteIds.filter(
          (id): id is string => typeof id === 'string',
        );
        if (noteIds.length < 2) continue;
        const name =
          typeof row.name === 'string' ? row.name.trim().slice(0, 60) : '';
        stacks.push({
          id: row.id,
          noteIds,
          x: Number(row.x) || 0,
          y: Number(row.y) || 0,
          ...(name ? { name } : {}),
        });
      }
      if (stacks.length > 0) result[lane] = stacks;
    }
    return result;
  } catch {
    return {};
  }
}

export function writeNoteCanvasStacks(
  value: Record<string, NoteCanvasStack[]>,
): void {
  storage.set(STACK_KEY, JSON.stringify(value));
}
