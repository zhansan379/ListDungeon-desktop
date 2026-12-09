import { computed, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import type { NoteGroupRow, NoteRow } from '@/data/rows';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import {
  createNote as createNoteRow,
  createNoteGroup as createNoteGroupRow,
  deleteNote as deleteNoteRow,
  deleteNoteGroup as deleteNoteGroupRow,
  listNoteGroups,
  listNotes,
  renameNoteGroup as renameNoteGroupRow,
  setNotePlacements,
  setNoteSortOrders,
  updateNote,
  type NotePlacement,
  type NotePlacementUpdate,
} from '@/data/services/noteService';
import { defaultNoteColor, isNoteColor, type NoteColor } from '@/domain/note';
import { getDatabase } from '@/platform/db';
import { notifyNotesChanged } from '@/platform/noteSync';
import { storage } from '@/platform/storage';
import { messageOf } from '@/utils/error';
import { reuseUnchangedRows, sameRowValue } from '@/utils/rowIdentity';

export const NOTE_LAST_GROUP_KEY = 'listdungeon.noteLastGroup';
const SAVE_DELAY = 500;

/** 分组筛选：'all' = 全部；null = 未分组；其余为分组 id。 */
export type NoteGroupFilter = string | null | 'all';

function readLastGroup(): NoteGroupFilter {
  const raw = storage.get(NOTE_LAST_GROUP_KEY);
  if (!raw) return 'all';
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null) return null;
    return typeof parsed === 'string' ? parsed : 'all';
  } catch {
    return 'all';
  }
}

export const useNoteStore = defineStore('note', () => {
  const db = shallowRef<AppDatabase | null>(null);
  const notes = ref<NoteRow[]>([]);
  const groups = ref<NoteGroupRow[]>([]);
  const groupFilter = ref<NoteGroupFilter>(readLastGroup());
  const activeNoteId = ref<string | null>(null);
  const loading = ref(false);
  const error = ref('');

  const pending = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let flushChain: Promise<void> = Promise.resolve();

  async function ensureDb(): Promise<AppDatabase> {
    if (!db.value) db.value = await getDatabase();
    return db.value;
  }

  const activeNote = computed(
    () => notes.value.find((note) => note.id === activeNoteId.value) ?? null,
  );

  const filteredNotes = computed(() => {
    const filter = groupFilter.value;
    if (filter === 'all') return notes.value;
    return notes.value.filter((note) => note.group_id === filter);
  });

  const groupCounts = computed(() => {
    const counts = new Map<string | null, number>();
    for (const note of notes.value) {
      counts.set(note.group_id, (counts.get(note.group_id) ?? 0) + 1);
    }
    return counts;
  });

  function setGroupFilter(value: NoteGroupFilter): void {
    groupFilter.value = value;
    storage.set(NOTE_LAST_GROUP_KEY, JSON.stringify(value));
    if (activeNote.value && groupFilter.value !== 'all') {
      if (activeNote.value.group_id !== groupFilter.value) {
        activeNoteId.value = filteredNotes.value[0]?.id ?? null;
      }
    }
  }

  function selectNote(id: string | null): void {
    activeNoteId.value = id;
  }

  /** 外部（AI 接口/另一个窗口）只改了一条便签时，其余卡片保持原引用跳过重渲染。 */
  function applyRows(nextNotes: NoteRow[], nextGroups: NoteGroupRow[]): void {
    const mergedNotes = reuseUnchangedRows(
      nextNotes,
      notes.value,
      sameRowValue,
    );
    const mergedGroups = reuseUnchangedRows(
      nextGroups,
      groups.value,
      sameRowValue,
    );
    if (mergedNotes !== notes.value) notes.value = mergedNotes;
    if (mergedGroups !== groups.value) groups.value = mergedGroups;
  }

  async function load(preferredNoteId?: string | null): Promise<void> {
    loading.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      const [nextNotes, nextGroups] = await Promise.all([
        listNotes(database),
        listNoteGroups(database),
      ]);
      applyRows(nextNotes, nextGroups);
      // 另一个窗口删掉当前分组后，回到「全部」，避免停在已不存在的筛选上。
      const filter = groupFilter.value;
      if (
        filter !== 'all' &&
        filter !== null &&
        !nextGroups.some((group) => group.id === filter)
      ) {
        setGroupFilter('all');
      }

      const preferred =
        preferredNoteId && nextNotes.some((note) => note.id === preferredNoteId)
          ? preferredNoteId
          : null;
      if (preferred) {
        activeNoteId.value = preferred;
        return;
      }
      if (
        activeNoteId.value &&
        nextNotes.some((note) => note.id === activeNoteId.value)
      ) {
        return;
      }
      activeNoteId.value = filteredNotes.value[0]?.id ?? null;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      loading.value = false;
    }
  }

  /** 外部保存/删除后同步列表，但不打断正在编辑的光标。 */
  async function refresh(): Promise<void> {
    const database = await ensureDb();
    try {
      const [nextNotes, nextGroups] = await Promise.all([
        listNotes(database),
        listNoteGroups(database),
      ]);
      applyRows(nextNotes, nextGroups);
      const filter = groupFilter.value;
      if (
        filter !== 'all' &&
        filter !== null &&
        !nextGroups.some((group) => group.id === filter)
      ) {
        setGroupFilter('all');
      }
      if (
        activeNoteId.value &&
        !nextNotes.some((note) => note.id === activeNoteId.value)
      ) {
        activeNoteId.value = filteredNotes.value[0]?.id ?? null;
      }
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  async function flush(): Promise<void> {
    if (pending.size === 0) return flushChain;
    const entries = Array.from(pending.entries());
    pending.clear();
    flushChain = flushChain.then(async () => {
      const database = await ensureDb();
      const now = Date.now();
      for (const [id, content] of entries) {
        await updateNote(database, id, { content }, now);
        const row = notes.value.find((note) => note.id === id);
        if (row) {
          // 不覆盖用户继续输入的新内容，只推进时间戳。
          row.updated_at = now;
          row.sync_at = now;
        }
      }
      notes.value = [...notes.value].sort(
        (a, b) => b.updated_at - a.updated_at || b.created_at - a.created_at,
      );
      await notifyNotesChanged();
    });
    return flushChain;
  }

  function setContent(id: string, content: string): void {
    const row = notes.value.find((note) => note.id === id);
    if (row) row.content = content;
    pending.set(id, content);
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        void flush().catch((errorValue) => {
          error.value = messageOf(errorValue);
        });
      }, SAVE_DELAY),
    );
  }

  async function flushNote(id: string): Promise<void> {
    const timer = timers.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.delete(id);
    }
    await flush();
  }

  /** 同组便签里最大的遮挡层级，新便签默认压在现有便签上面。 */
  function nextZIndex(groupId: string | null): number {
    let max = 0;
    for (const note of notes.value) {
      if (note.group_id === groupId && note.z_index > max) max = note.z_index;
    }
    return max + 1;
  }

  async function createNote(
    groupId: string | null = groupFilter.value === 'all'
      ? null
      : groupFilter.value,
    placement?: { x: number; y: number },
  ): Promise<NoteRow | null> {
    try {
      const database = await ensureDb();
      const row = await createNoteRow(
        database,
        groupId,
        defaultNoteColor(),
        Date.now(),
        {
          pos_x: placement ? Math.round(placement.x) : null,
          pos_y: placement ? Math.round(placement.y) : null,
          z_index: nextZIndex(groupId),
        },
      );
      notes.value = [row, ...notes.value];
      activeNoteId.value = row.id;
      await notifyNotesChanged();
      return row;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
      return null;
    }
  }

  async function setColor(id: string, color: NoteColor): Promise<void> {
    const row = notes.value.find((note) => note.id === id);
    if (!row || row.color === color) return;
    row.color = color;
    try {
      await updateNote(await ensureDb(), id, { color });
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  /** 框选后统一改色：内存一次改完，只通知一次外部窗口。 */
  async function setColors(ids: string[], color: NoteColor): Promise<void> {
    const targets = notes.value.filter(
      (note) => ids.includes(note.id) && note.color !== color,
    );
    if (targets.length === 0) return;
    for (const note of targets) note.color = color;
    try {
      const database = await ensureDb();
      for (const note of targets) {
        await updateNote(database, note.id, { color });
      }
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  async function moveNoteGroup(
    id: string,
    groupId: string | null,
  ): Promise<void> {
    const row = notes.value.find((note) => note.id === id);
    if (!row || row.group_id === groupId) return;
    row.group_id = groupId;
    // 正在分组筛选里移动当前便签时，跟着切到目标分组，别让编辑区里的便签从列表消失。
    if (
      groupFilter.value !== 'all' &&
      activeNoteId.value === id &&
      groupFilter.value !== groupId
    ) {
      setGroupFilter(groupId);
    }
    try {
      await updateNote(await ensureDb(), id, { group_id: groupId });
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  /** 框选后批量移入分组/移出分组，同样只通知一次。 */
  async function moveNotesGroup(
    ids: string[],
    groupId: string | null,
  ): Promise<void> {
    const targets = notes.value.filter(
      (note) => ids.includes(note.id) && note.group_id !== groupId,
    );
    if (targets.length === 0) return;
    for (const note of targets) note.group_id = groupId;
    if (
      groupFilter.value !== 'all' &&
      activeNoteId.value &&
      ids.includes(activeNoteId.value) &&
      groupFilter.value !== groupId
    ) {
      setGroupFilter(groupId);
    }
    try {
      const database = await ensureDb();
      for (const note of targets) {
        await updateNote(database, note.id, { group_id: groupId });
      }
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  /** 看板拖动后写入同组顺序；不更新 updated_at 的编辑时间。 */
  async function reorderNotes(
    orders: Array<{ id: string; sort_order: number }>,
  ): Promise<void> {
    if (orders.length === 0) return;
    try {
      await setNoteSortOrders(await ensureDb(), orders);
      const next = new Map(
        orders.map((item) => [item.id, item.sort_order] as const),
      );
      for (const note of notes.value) {
        const order = next.get(note.id);
        if (order !== undefined) note.sort_order = order;
      }
      notes.value = [...notes.value].sort(
        (a, b) =>
          a.sort_order - b.sort_order ||
          b.updated_at - a.updated_at ||
          b.created_at - a.created_at ||
          b.id.localeCompare(a.id),
      );
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  async function persistPlacements(
    updates: NotePlacementUpdate[],
  ): Promise<void> {
    if (updates.length === 0) return;
    try {
      await setNotePlacements(await ensureDb(), updates);
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  /** 画布拖动：只改位置，不推进 updated_at，也不动 sort_order。 */
  async function setNotePlacement(
    id: string,
    patch: NotePlacement,
  ): Promise<void> {
    const row = notes.value.find((note) => note.id === id);
    if (!row) return;
    if (patch.pos_x !== undefined) row.pos_x = patch.pos_x;
    if (patch.pos_y !== undefined) row.pos_y = patch.pos_y;
    if (patch.z_index !== undefined) row.z_index = patch.z_index;
    if (patch.width !== undefined) row.width = patch.width;
    await persistPlacements([{ id, ...patch }]);
  }

  /** 批量写画布位置：自动排版和框选式移动只发一次库写。 */
  async function placeNotes(
    items: Array<{ id: string; x: number; y: number }>,
  ): Promise<void> {
    const updates: NotePlacementUpdate[] = [];
    for (const item of items) {
      const row = notes.value.find((note) => note.id === item.id);
      if (!row) continue;
      const x = Math.round(item.x);
      const y = Math.round(item.y);
      row.pos_x = x;
      row.pos_y = y;
      updates.push({ id: item.id, pos_x: x, pos_y: y });
    }
    await persistPlacements(updates);
  }

  /** 自由画布拖边框调宽：和位置一起写库，内容由浏览器按新宽度重排。 */
  async function setNoteSize(
    id: string,
    size: { x: number; y: number; width: number },
  ): Promise<void> {
    const row = notes.value.find((note) => note.id === id);
    if (!row) return;
    const x = Math.round(size.x);
    const y = Math.round(size.y);
    const width = Math.round(size.width);
    row.pos_x = x;
    row.pos_y = y;
    row.width = width;
    await persistPlacements([{ id, pos_x: x, pos_y: y, width }]);
  }

  async function bringNoteToFront(id: string): Promise<void> {
    const row = notes.value.find((note) => note.id === id);
    if (!row) return;
    let max = Number.NEGATIVE_INFINITY;
    for (const note of notes.value) {
      if (note.id !== id && note.group_id === row.group_id) {
        max = Math.max(max, note.z_index);
      }
    }
    if (max === Number.NEGATIVE_INFINITY || row.z_index > max) return;
    await setNotePlacement(id, { z_index: max + 1 });
  }

  async function sendNoteToBack(id: string): Promise<void> {
    const row = notes.value.find((note) => note.id === id);
    if (!row) return;
    let min = Number.POSITIVE_INFINITY;
    for (const note of notes.value) {
      if (note.id !== id && note.group_id === row.group_id) {
        min = Math.min(min, note.z_index);
      }
    }
    if (min === Number.POSITIVE_INFINITY || row.z_index < min) return;
    await setNotePlacement(id, { z_index: min - 1 });
  }

  async function removeNote(id: string): Promise<void> {
    try {
      const timer = timers.get(id);
      if (timer) {
        clearTimeout(timer);
        timers.delete(id);
      }
      pending.delete(id);
      await deleteNoteRow(await ensureDb(), id);
      notes.value = notes.value.filter((note) => note.id !== id);
      if (activeNoteId.value === id) {
        activeNoteId.value = filteredNotes.value[0]?.id ?? null;
      }
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  /** 框选后批量删除：先清掉各自的待写正文，再统一软删除。 */
  async function removeNotes(ids: string[]): Promise<void> {
    const targetSet = new Set(ids);
    const targets = notes.value.filter((note) => targetSet.has(note.id));
    if (targets.length === 0) return;
    try {
      const database = await ensureDb();
      for (const note of targets) {
        const timer = timers.get(note.id);
        if (timer) {
          clearTimeout(timer);
          timers.delete(note.id);
        }
        pending.delete(note.id);
        await deleteNoteRow(database, note.id);
      }
      notes.value = notes.value.filter((note) => !targetSet.has(note.id));
      if (activeNoteId.value && targetSet.has(activeNoteId.value)) {
        activeNoteId.value = filteredNotes.value[0]?.id ?? null;
      }
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  async function createGroup(name: string): Promise<NoteGroupRow | null> {
    try {
      const row = await createNoteGroupRow(await ensureDb(), name);
      groups.value = [...groups.value, row];
      groupFilter.value = row.id;
      storage.set(NOTE_LAST_GROUP_KEY, JSON.stringify(row.id));
      await notifyNotesChanged();
      return row;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
      return null;
    }
  }

  async function renameGroup(id: string, name: string): Promise<void> {
    try {
      await renameNoteGroupRow(await ensureDb(), id, name);
      const row = groups.value.find((group) => group.id === id);
      if (row) row.name = name.trim();
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  async function removeGroup(id: string): Promise<void> {
    try {
      await deleteNoteGroupRow(await ensureDb(), id);
      groups.value = groups.value.filter((group) => group.id !== id);
      for (const note of notes.value) {
        if (note.group_id === id) note.group_id = null;
      }
      if (groupFilter.value === id) setGroupFilter(null);
      await notifyNotesChanged();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  function normalizeColor(value: string): NoteColor {
    return isNoteColor(value) ? value : defaultNoteColor();
  }

  return {
    notes,
    groups,
    groupFilter,
    activeNoteId,
    activeNote,
    filteredNotes,
    groupCounts,
    loading,
    error,
    load,
    refresh,
    flush,
    flushNote,
    setContent,
    selectNote,
    setGroupFilter,
    createNote,
    setColor,
    setColors,
    moveNoteGroup,
    moveNotesGroup,
    reorderNotes,
    setNotePlacement,
    placeNotes,
    setNoteSize,
    bringNoteToFront,
    sendNoteToBack,
    removeNote,
    removeNotes,
    createGroup,
    renameGroup,
    removeGroup,
    normalizeColor,
  };
});
