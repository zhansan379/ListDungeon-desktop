<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import NoteCanvas from '@/components/note/NoteCanvas.vue';
import NoteCardMenu from '@/components/note/NoteCardMenu.vue';
import NoteFreeCanvas from '@/components/note/NoteFreeCanvas.vue';
import NoteSelectionMenu from '@/components/note/NoteSelectionMenu.vue';
import PromptDialog from '@/components/PromptDialog.vue';
import { useNoteStore } from '@/stores/note';
import { useFeatureFlags } from '@/platform/features';
import { confirmModal } from '@/platform/confirm';
import { listenNotesChanged } from '@/platform/noteSync';
import { openNoteWidget } from '@/platform/noteWidget';
import { noteColorSpec } from '@/domain/note';
import {
  notePlainText,
  notePreviewInfo,
  sanitizeNoteHtml,
  type NotePreviewInfo,
} from '@/utils/noteHtml';
import type { NoteRow } from '@/data/rows';
import { useDialogFocus } from '@/composables/useDialogFocus';
import { useI18n } from '@/i18n';
import {
  readNoteCanvasStacks,
  writeNoteCanvasStacks,
  type NoteCanvasStack,
} from '@/platform/noteStacks';

const route = useRoute();
const router = useRouter();
const store = useNoteStore();
const { notesEnabled } = useFeatureFlags();
const { t, locale } = useI18n();

defineOptions({ name: 'NotePage' });

/** 未分组在看板里的虚拟分区 key。 */
const UNGROUPED_KEY = '__ungrouped__';
/** 拖拽起手距离，小于它仍然算点击。 */
const DRAG_SLOP = 6;
/** 拖动结束后短时间内吞掉 click/dblclick，避免拖完顺手打开编辑器。 */
const DRAG_CLICK_GUARD = 320;

interface NoteCardView {
  note: NoteRow;
  preview: NotePreviewInfo;
}

interface NoteLane {
  key: string;
  /** null = 未分组 */
  id: string | null;
  name: string;
  cards: NoteCardView[];
}

interface DragState {
  noteId: string;
  fromKey: string;
  pointerId: number;
  startX: number;
  startY: number;
  element: HTMLElement;
  ghost: HTMLElement | null;
  active: boolean;
}

type NoteViewMode = 'canvas' | 'board';

const cardMenu = ref<{
  noteId: string;
  groupId: string | null;
  color: string;
  x: number;
  y: number;
} | null>(null);
const groupMenu = ref<{
  id: string;
  name: string;
  x: number;
  y: number;
} | null>(null);
const groupDialog = ref<'create' | string | null>(null);
const groupDraft = ref('');
const groupDialogForSelection = ref(false);
const selectionMenu = ref<{
  ids: string[];
  color: string | null;
  x: number;
  y: number;
} | null>(null);
const stackMenu = ref<{ id: string; x: number; y: number } | null>(null);
const stackRenameId = ref<string | null>(null);
const stackRenameDraft = ref('');
const selectedIds = ref<string[]>([]);
const stacksByLane = ref<Record<string, NoteCanvasStack[]>>(
  readNoteCanvasStacks(),
);
const dragNoteId = ref<string | null>(null);
const dragPlacement = ref<{ laneKey: string; index: number } | null>(null);
const focusedLaneKey = ref<string | null>(null);
const viewMode = ref<NoteViewMode>('canvas');
const query = ref('');
const editorOpen = ref(false);
const boardEl = ref<HTMLElement | null>(null);
const editorEl = ref<HTMLElement | null>(null);
const freeCanvasRef = ref<InstanceType<typeof NoteFreeCanvas> | null>(null);

let unsubscribeNotes: (() => void) | null = null;
let drag: DragState | null = null;
let lastDragEnd = 0;
let pointerX = 0;
let pointerY = 0;
let scrollFrame = 0;
let placementFrame = 0;

useDialogFocus(editorOpen, editorEl, () => {
  editorOpen.value = false;
});

const searching = computed(() => query.value.trim().length > 0);

/** 便签正文缓存：普通文字与小写版本，避免每敲一个字都重新解析富文本。 */
const searchTextCache = new Map<string, { text: string; lower: string }>();

function noteSearchText(note: NoteRow): { text: string; lower: string } {
  const cached = searchTextCache.get(note.content);
  if (cached) return cached;
  const text = notePlainText(note.content).replace(/\s+/g, ' ').trim();
  const value = { text, lower: text.toLowerCase() };
  if (searchTextCache.size >= 400) searchTextCache.clear();
  searchTextCache.set(note.content, value);
  return value;
}

/** 命中位置在预览长度之外时，把摘要窗口挪到命中词附近。 */
function noteCardView(note: NoteRow, needle: string): NoteCardView {
  const preview = notePreviewInfo(note.content, 160);
  if (!needle) return { note, preview };
  const { text } = noteSearchText(note);
  const at = text.toLowerCase().indexOf(needle);
  if (at < 0 || !preview.text) return { note, preview };
  const start = Math.max(0, at - 40);
  const end = start + 160;
  return {
    note,
    preview: {
      ...preview,
      text: `${start > 0 ? '…' : ''}${text.slice(start, end)}${
        end < text.length ? '…' : ''
      }`,
    },
  };
}

const lanes = computed<NoteLane[]>(() => {
  const needle = query.value.trim().toLowerCase();
  const groupIds = new Set(store.groups.map((group) => group.id));
  const buckets = new Map<string | null, NoteCardView[]>();
  for (const note of store.notes) {
    if (needle && !noteSearchText(note).lower.includes(needle)) continue;
    const groupId =
      note.group_id && groupIds.has(note.group_id) ? note.group_id : null;
    let bucket = buckets.get(groupId);
    if (!bucket) {
      bucket = [];
      buckets.set(groupId, bucket);
    }
    bucket.push(noteCardView(note, needle));
  }

  const result: NoteLane[] = store.groups.map((group) => ({
    key: group.id,
    id: group.id,
    name: group.name,
    cards: buckets.get(group.id) ?? [],
  }));
  result.push({
    key: UNGROUPED_KEY,
    id: null,
    name: store.groups.length === 0 ? t('note.all') : t('common.ungrouped'),
    cards: buckets.get(null) ?? [],
  });
  return result;
});

const visibleLanes = computed(() => {
  const key = focusedLaneKey.value;
  if (!key) return lanes.value;
  return lanes.value.filter((lane) => lane.key === key);
});

const focusedLane = computed(
  () => lanes.value.find((lane) => lane.key === focusedLaneKey.value) ?? null,
);

const isCanvasMode = computed(
  () => focusedLane.value !== null && viewMode.value === 'canvas',
);

/** 画布直接渲染原始富文本，位置/层级由便签行上的字段决定。 */
const canvasCards = computed(() => {
  const lane = focusedLane.value;
  if (!lane) return [];
  return lane.cards.map((card) => ({
    note: card.note,
    html: sanitizeNoteHtml(card.note.content),
    label: cardLabel(card),
    time: formatTime(card.note.updated_at),
  }));
});

/** 折叠堆按当前画布里实际存在的便签过滤，删掉/移走的成员自动消失。 */
const laneStacks = computed<NoteCanvasStack[]>(() => {
  const key = focusedLaneKey.value;
  if (!key) return [];
  const present = new Set(canvasCards.value.map((card) => card.note.id));
  return (stacksByLane.value[key] ?? [])
    .map((stack) => ({
      ...stack,
      noteIds: stack.noteIds.filter((id) => present.has(id)),
    }))
    .filter((stack) => stack.noteIds.length >= 2);
});

function persistStacks(): void {
  writeNoteCanvasStacks(stacksByLane.value);
}

/** 拖动期间把被拖便签临时放进目标槽位，用于实时让位和 FLIP 补间。 */
const displayLanes = computed(() => {
  const noteId = dragNoteId.value;
  const placement = dragPlacement.value;
  const base = visibleLanes.value;
  if (!noteId || !placement) return base;
  const source = lanes.value.find((lane) =>
    lane.cards.some((card) => card.note.id === noteId),
  );
  if (!source) return base;
  const dragged = source.cards.find((card) => card.note.id === noteId);
  if (!dragged) return base;
  return base.map((lane) => {
    const cards = lane.cards.filter((card) => card.note.id !== noteId);
    if (lane.key === placement.laneKey) {
      const index = Math.max(0, Math.min(placement.index, cards.length));
      cards.splice(index, 0, dragged);
    }
    return { ...lane, cards };
  });
});

const boardLanes = computed(() => {
  const base = isCanvasMode.value
    ? focusedLane.value
      ? [focusedLane.value]
      : []
    : displayLanes.value;
  if (!searching.value || isCanvasMode.value) return base;
  // 搜索时收掉没有命中的分组，只看结果集中在哪些组。
  return base.filter((lane) => lane.cards.length > 0);
});

const searchResultCount = computed(() =>
  lanes.value.reduce((total, lane) => total + lane.cards.length, 0),
);

const searchPattern = computed(() => {
  const needle = query.value.trim();
  if (!needle) return null;
  return new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
});

interface HighlightPart {
  text: string;
  hit: boolean;
}

/** 把卡片摘要切成命中/未命中片段，命中部分加下划线。 */
function highlightParts(text: string): HighlightPart[] {
  const pattern = searchPattern.value;
  if (!pattern || !text) return [{ text, hit: false }];
  const parts: HighlightPart[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ text: text.slice(last, index), hit: false });
    parts.push({ text: match[0], hit: true });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hit: false });
  return parts.length > 0 ? parts : [{ text, hit: false }];
}

function clearSearch(): void {
  query.value = '';
}

function toggleLaneFocus(key: string): void {
  selectionMenu.value = null;
  stackMenu.value = null;
  selectedIds.value = [];
  if (focusedLaneKey.value === key) {
    focusedLaneKey.value = null;
    return;
  }
  focusedLaneKey.value = key;
  // 每次打开分组默认进入自由画布；列表样式仍可随时切回。
  viewMode.value = 'canvas';
}

function toggleViewMode(): void {
  selectionMenu.value = null;
  stackMenu.value = null;
  selectedIds.value = [];
  viewMode.value = viewMode.value === 'canvas' ? 'board' : 'canvas';
}

function formatTime(value: number): string {
  const date = new Date(value);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return new Intl.DateTimeFormat(
    locale.value,
    sameDay
      ? { hour: '2-digit', minute: '2-digit' }
      : { month: 'numeric', day: 'numeric' },
  ).format(date);
}

function cardStyle(note: NoteRow): Record<string, string> {
  const spec = noteColorSpec(note.color);
  return { backgroundColor: spec.bg, color: spec.ink };
}

function cardLabel(card: NoteCardView): string {
  if (card.preview.text) return card.preview.text;
  return card.preview.images > 0 ? t('note.imagePreview') : t('note.empty');
}

function openMenu(note: NoteRow, event: MouseEvent): void {
  event.preventDefault();
  cardMenu.value = {
    noteId: note.id,
    groupId: note.group_id,
    color: note.color,
    x: event.clientX,
    y: event.clientY,
  };
}

function openGroupMenuAt(id: string, name: string, x: number, y: number): void {
  groupMenu.value = {
    id,
    name,
    x: Math.min(x, Math.max(8, window.innerWidth - 170)),
    y: Math.min(y, Math.max(8, window.innerHeight - 110)),
  };
}

function openGroupMenu(id: string, name: string, event: MouseEvent): void {
  event.preventDefault();
  openGroupMenuAt(id, name, event.clientX, event.clientY);
}

function openGroupMenuFromButton(
  id: string,
  name: string,
  event: MouseEvent,
): void {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  openGroupMenuAt(id, name, rect.left, rect.bottom + 4);
}

function openLaneMenu(lane: NoteLane, event: MouseEvent): void {
  if (!lane.id) return;
  openGroupMenu(lane.id, lane.name, event);
}

async function newNote(groupId: string | null): Promise<void> {
  cardMenu.value = null;
  const placement =
    isCanvasMode.value && focusedLane.value?.id === groupId
      ? (freeCanvasRef.value?.suggestPosition() ?? undefined)
      : undefined;
  const note = await store.createNote(groupId, placement);
  if (!note) return;
  store.selectNote(note.id);
  editorOpen.value = true;
}

function newNoteFromToolbar(): void {
  void newNote(focusedLane.value?.id ?? null);
}

function setFreeCanvasRef(el: unknown): void {
  freeCanvasRef.value =
    (el as InstanceType<typeof NoteFreeCanvas> | null) ?? null;
}

function onCanvasSelect(noteId: string | null): void {
  store.selectNote(noteId);
}

function onCanvasEdit(noteId: string): void {
  store.selectNote(noteId);
  editorOpen.value = true;
}

function onCanvasPlace(
  items: Array<{ id: string; x: number; y: number }>,
): void {
  void store.placeNotes(items);
}

function onCanvasResize(
  items: Array<{ id: string; x: number; y: number; width: number }>,
): void {
  for (const item of items) {
    void store.setNoteSize(item.id, item);
  }
}

function onCanvasFront(noteId: string): void {
  cardMenu.value = null;
  void store.bringNoteToFront(noteId);
}

function onCanvasBack(noteId: string): void {
  cardMenu.value = null;
  void store.sendNoteToBack(noteId);
}

function onCanvasMenu(note: NoteRow, event: MouseEvent): void {
  openMenu(note, event);
}

function onCanvasSelection(ids: string[]): void {
  selectedIds.value = ids;
  if (ids.length === 0) {
    selectionMenu.value = null;
    stackMenu.value = null;
  }
}

function selectionColor(ids: string[]): string | null {
  const colors = new Set(
    ids
      .map((id) => store.notes.find((note) => note.id === id)?.color)
      .filter((color): color is string => Boolean(color)),
  );
  return colors.size === 1 ? (Array.from(colors)[0] ?? null) : null;
}

function onCanvasSelectionMenu(ids: string[], event: MouseEvent): void {
  if (ids.length === 0) return;
  stackMenu.value = null;
  selectedIds.value = ids;
  selectionMenu.value = {
    ids: ids.slice(),
    color: selectionColor(ids),
    x: event.clientX,
    y: event.clientY,
  };
}

function clearCanvasSelection(): void {
  selectionMenu.value = null;
  selectedIds.value = [];
  freeCanvasRef.value?.clearSelection();
}

async function applySelectionColor(color: string): Promise<void> {
  const ids = selectionMenu.value?.ids ?? [];
  selectionMenu.value = null;
  if (ids.length === 0) return;
  await store.setColors(ids, store.normalizeColor(color));
}

function foldCanvasSelection(): void {
  const folded = freeCanvasRef.value?.foldSelection() ?? null;
  selectionMenu.value = null;
  const key = focusedLaneKey.value;
  if (!folded || !key) return;
  const present = new Set(canvasCards.value.map((card) => card.note.id));
  const current = (stacksByLane.value[key] ?? [])
    .map((stack) => ({
      ...stack,
      noteIds: stack.noteIds.filter((id) => present.has(id)),
    }))
    .filter((stack) => stack.noteIds.length >= 2);
  stacksByLane.value = {
    ...stacksByLane.value,
    [key]: [
      ...current,
      {
        id: `stack-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        ...folded,
      },
    ],
  };
  persistStacks();
  selectedIds.value = [];
}

function expandCanvasStack(id: string): void {
  stackMenu.value = null;
  const key = focusedLaneKey.value;
  if (!key) return;
  const stacks = stacksByLane.value[key] ?? [];
  if (!stacks.some((stack) => stack.id === id)) return;
  stacksByLane.value = {
    ...stacksByLane.value,
    [key]: stacks.filter((stack) => stack.id !== id),
  };
  persistStacks();
}

function onCanvasStackMenu(stack: NoteCanvasStack, event: MouseEvent): void {
  selectionMenu.value = null;
  stackMenu.value = {
    id: stack.id,
    x: Math.min(event.clientX, Math.max(8, window.innerWidth - 190)),
    y: Math.min(event.clientY, Math.max(8, window.innerHeight - 130)),
  };
}

function openStackRename(id: string): void {
  const key = focusedLaneKey.value;
  const stack = key
    ? (stacksByLane.value[key] ?? []).find((item) => item.id === id)
    : null;
  stackMenu.value = null;
  if (!stack) return;
  stackRenameId.value = id;
  stackRenameDraft.value = stack.name ?? '';
}

function closeStackRename(): void {
  stackRenameId.value = null;
  stackRenameDraft.value = '';
}

function confirmStackRename(value: string): void {
  const id = stackRenameId.value;
  const key = focusedLaneKey.value;
  stackRenameId.value = null;
  stackRenameDraft.value = '';
  if (!id || !key) return;
  const stacks = stacksByLane.value[key] ?? [];
  if (!stacks.some((stack) => stack.id === id)) return;
  const name = value.trim().slice(0, 60);
  stacksByLane.value = {
    ...stacksByLane.value,
    [key]: stacks.map((stack) =>
      stack.id === id ? { ...stack, name: name || undefined } : stack,
    ),
  };
  persistStacks();
}

function onCanvasArrange(payload: {
  placements: Array<{ id: string; x: number; y: number }>;
  stacks: Array<{ id: string; x: number; y: number }>;
}): void {
  const key = focusedLaneKey.value;
  if (key && payload.stacks.length > 0) {
    const moves = new Map(payload.stacks.map((item) => [item.id, item]));
    const stacks = stacksByLane.value[key] ?? [];
    if (stacks.some((stack) => moves.has(stack.id))) {
      stacksByLane.value = {
        ...stacksByLane.value,
        [key]: stacks.map((stack) => {
          const move = moves.get(stack.id);
          return move ? { ...stack, x: move.x, y: move.y } : stack;
        }),
      };
      persistStacks();
    }
  }
  if (payload.placements.length > 0) {
    void store.placeNotes(payload.placements);
  }
}

function onCanvasStackMove(payload: {
  id: string;
  x: number;
  y: number;
  placements: Array<{ id: string; x: number; y: number }>;
}): void {
  const key = focusedLaneKey.value;
  if (!key) return;
  const stacks = stacksByLane.value[key] ?? [];
  if (!stacks.some((stack) => stack.id === payload.id)) return;
  stacksByLane.value = {
    ...stacksByLane.value,
    [key]: stacks.map((stack) =>
      stack.id === payload.id
        ? { ...stack, x: payload.x, y: payload.y }
        : stack,
    ),
  };
  persistStacks();
  void store.placeNotes(payload.placements);
}

async function moveSelection(groupId: string | null): Promise<void> {
  const ids = selectionMenu.value?.ids ?? [];
  selectionMenu.value = null;
  if (ids.length === 0) return;
  await store.moveNotesGroup(ids, groupId);
  selectedIds.value = [];
  freeCanvasRef.value?.clearSelection();
}

async function removeSelection(): Promise<void> {
  const ids = selectionMenu.value?.ids ?? [];
  selectionMenu.value = null;
  if (ids.length === 0) return;
  const ok = await confirmModal({
    title: t('note.selectionDeleteTitle', { count: ids.length }),
    content: t('note.deleteBody'),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  for (const id of ids) await store.flushNote(id);
  await store.removeNotes(ids);
  selectedIds.value = [];
  freeCanvasRef.value?.clearSelection();
}

function newGroupFromSelection(): void {
  if (selectedIds.value.length === 0) return;
  selectionMenu.value = null;
  groupDraft.value = '';
  groupDialogForSelection.value = true;
  groupDialog.value = 'create';
}

function onCanvasContent(noteId: string, html: string): void {
  store.setContent(noteId, html);
}

function onCanvasColor(color: string): void {
  if (!store.activeNote) return;
  void store.setColor(store.activeNote.id, store.normalizeColor(color));
}

function onCardMenuColor(noteId: string, color: string): void {
  cardMenu.value = null;
  void store.setColor(noteId, store.normalizeColor(color));
}

async function removeNoteById(id: string): Promise<boolean> {
  const ok = await confirmModal({
    title: t('note.deleteTitle'),
    content: t('note.deleteBody'),
    confirmText: t('common.delete'),
    danger: true,
  });
  cardMenu.value = null;
  if (!ok) return false;
  await store.flushNote(id);
  await store.removeNote(id);
  return true;
}

async function removeNote(id: string): Promise<void> {
  await removeNoteById(id);
}

async function onCanvasRemove(): Promise<void> {
  const note = store.activeNote;
  if (!note) return;
  const removed = await removeNoteById(note.id);
  if (removed) editorOpen.value = false;
}

function onCanvasFlush(): void {
  void store.flush();
}

async function moveNote(noteId: string, groupId: string | null): Promise<void> {
  cardMenu.value = null;
  await store.moveNoteGroup(noteId, groupId);
}

function openCreateGroup(): void {
  groupDraft.value = '';
  groupDialogForSelection.value = false;
  groupDialog.value = 'create';
  groupMenu.value = null;
}

function closeGroupDialog(): void {
  groupDialog.value = null;
  groupDialogForSelection.value = false;
}

function openRenameGroup(id: string, name: string): void {
  groupDraft.value = name;
  groupDialog.value = id;
  groupMenu.value = null;
}

async function confirmGroup(value: string): Promise<void> {
  const mode = groupDialog.value;
  const moveIds = groupDialogForSelection.value
    ? selectedIds.value.slice()
    : [];
  groupDialog.value = null;
  groupDialogForSelection.value = false;
  if (mode === 'create') {
    const group = await store.createGroup(value);
    if (group && moveIds.length > 0) {
      await store.moveNotesGroup(moveIds, group.id);
      selectedIds.value = [];
      focusedLaneKey.value = group.id;
      viewMode.value = 'canvas';
    }
  } else if (mode) {
    await store.renameGroup(mode, value);
  }
}

async function removeGroup(id: string, name: string): Promise<void> {
  groupMenu.value = null;
  const ok = await confirmModal({
    title: t('note.groupDeleteTitle', { name }),
    content: t('note.groupDeleteBody'),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  await store.removeGroup(id);
}

async function openDesktopNote(): Promise<void> {
  await openNoteWidget({
    kind: 'open',
    noteId: store.activeNoteId ?? undefined,
  });
}

function onCardPointerDown(
  note: NoteRow,
  laneKey: string,
  event: PointerEvent,
): void {
  if (event.button !== 0 || !event.isPrimary || editorOpen.value) return;
  drag = {
    noteId: note.id,
    fromKey: laneKey,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    element: event.currentTarget as HTMLElement,
    ghost: null,
    active: false,
  };
  pointerX = event.clientX;
  pointerY = event.clientY;
  try {
    drag.element.setPointerCapture(event.pointerId);
  } catch {
    // 合成事件没有指针捕获也能靠 window 监听完成拖拽。
  }
}

function beginDrag(state: DragState): void {
  const rect = state.element.getBoundingClientRect();
  const ghost = state.element.cloneNode(true) as HTMLElement;
  ghost.classList.remove('is-active', 'is-dragging-card', 'note-card-move');
  ghost.classList.add('note-card-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.tabIndex = -1;
  ghost.style.left = `${rect.left}px`;
  ghost.style.top = `${rect.top}px`;
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  document.body.appendChild(ghost);
  state.ghost = ghost;
  const sourceLane = lanes.value.find((lane) => lane.key === state.fromKey);
  const sourceIndex =
    sourceLane?.cards.findIndex((card) => card.note.id === state.noteId) ?? 0;
  dragNoteId.value = state.noteId;
  dragPlacement.value = { laneKey: state.fromKey, index: sourceIndex };
  document.body.classList.add('is-note-dragging');
  startBoardAutoScroll();
}

function moveGhost(state: DragState, x: number, y: number): void {
  if (!state.ghost) return;
  state.ghost.style.transform = `translate3d(${x - state.startX}px, ${
    y - state.startY
  }px, 0)`;
}

function laneKeyAt(x: number, y: number): string | null {
  const hit = document.elementFromPoint(x, y);
  const lane =
    hit instanceof Element ? hit.closest<HTMLElement>('[data-lane-key]') : null;
  return lane?.dataset.laneKey ?? null;
}

/** 插入位置按其余卡片水平中线判断，被拖卡片本身不参与计算。 */
function dropIndexAt(laneKey: string, x: number): number {
  const lane = boardEl.value?.querySelector<HTMLElement>(
    `[data-lane-key="${laneKey}"]`,
  );
  const cards = lane
    ? Array.from(
        lane.querySelectorAll<HTMLElement>('.note-lane-cards .note-card'),
      ).filter((card) => card.dataset.noteId !== dragNoteId.value)
    : [];
  for (let index = 0; index < cards.length; index += 1) {
    const rect = cards[index]!.getBoundingClientRect();
    if (x < rect.left + rect.width / 2) return index;
  }
  return cards.length;
}

function schedulePlacement(): void {
  if (placementFrame) return;
  placementFrame = requestAnimationFrame(() => {
    placementFrame = 0;
    applyPlacementFromPointer();
  });
}

function applyPlacementFromPointer(): void {
  const state = drag;
  if (!state?.active) return;
  const laneKey = laneKeyAt(pointerX, pointerY);
  if (!laneKey) return;
  const index = dropIndexAt(laneKey, pointerX);
  const current = dragPlacement.value;
  if (current && current.laneKey === laneKey && current.index === index) return;
  dragPlacement.value = { laneKey, index };
}

function startBoardAutoScroll(): void {
  stopBoardAutoScroll();
  const step = (): void => {
    const state = drag;
    if (!state?.active) return;
    scrollFrame = requestAnimationFrame(step);
    const board = boardEl.value;
    if (!board) return;
    const rect = board.getBoundingClientRect();
    if (pointerX < rect.left - 24 || pointerX > rect.right + 24) return;
    if (pointerY > rect.top && pointerY < rect.top + 48) {
      board.scrollTop -= 12;
    } else if (pointerY < rect.bottom && pointerY > rect.bottom - 48) {
      board.scrollTop += 12;
    }

    // 单条泳道太长时，靠近左右边缘也自动横向滚动。
    const laneKey = laneKeyAt(pointerX, pointerY);
    if (!laneKey) return;
    const laneCards = board.querySelector<HTMLElement>(
      `[data-lane-key="${laneKey}"] .note-lane-cards`,
    );
    if (!laneCards) return;
    const laneRect = laneCards.getBoundingClientRect();
    if (pointerY < laneRect.top || pointerY > laneRect.bottom) return;
    const before = laneCards.scrollLeft;
    if (pointerX < laneRect.left + 48) laneCards.scrollLeft -= 12;
    else if (pointerX > laneRect.right - 48) laneCards.scrollLeft += 12;
    if (laneCards.scrollLeft !== before) schedulePlacement();
  };
  scrollFrame = requestAnimationFrame(step);
}

function stopBoardAutoScroll(): void {
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;
  if (placementFrame) cancelAnimationFrame(placementFrame);
  placementFrame = 0;
}

function cleanupDrag(state: DragState): void {
  state.ghost?.remove();
  state.ghost = null;
  document.body.classList.remove('is-note-dragging');
  dragNoteId.value = null;
  dragPlacement.value = null;
  stopBoardAutoScroll();
  try {
    if (state.element.hasPointerCapture(state.pointerId)) {
      state.element.releasePointerCapture(state.pointerId);
    }
  } catch {
    // 指针已被浏览器释放时忽略。
  }
}

function onWindowPointerMove(event: PointerEvent): void {
  const state = drag;
  if (!state || event.pointerId !== state.pointerId) return;
  pointerX = event.clientX;
  pointerY = event.clientY;

  if (!state.active) {
    const distance = Math.hypot(
      event.clientX - state.startX,
      event.clientY - state.startY,
    );
    if (distance < DRAG_SLOP) return;
    state.active = true;
    beginDrag(state);
  }

  event.preventDefault();
  moveGhost(state, event.clientX, event.clientY);
  schedulePlacement();
}

function settleGhost(state: DragState): Promise<void> {
  const ghost = state.ghost;
  const target = boardEl.value?.querySelector<HTMLElement>(
    `[data-note-id="${state.noteId}"]`,
  );
  if (
    !ghost ||
    !target ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return Promise.resolve();
  }
  const targetRect = target.getBoundingClientRect();
  const baseLeft = Number.parseFloat(ghost.style.left) || 0;
  const baseTop = Number.parseFloat(ghost.style.top) || 0;
  const toX = targetRect.left - baseLeft;
  const toY = targetRect.top - baseTop;
  const from = getComputedStyle(ghost).transform;
  const animation = ghost.animate(
    [
      { transform: from === 'none' ? 'translate3d(0, 0, 0)' : from },
      { transform: `translate3d(${toX}px, ${toY}px, 0)` },
    ],
    {
      duration: 170,
      easing: 'cubic-bezier(0.2, 0, 0, 1)',
      fill: 'forwards',
    },
  );
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    animation.finished.catch(() => undefined).finally(finish);
    // 窗口失焦/后台时 WAAPI 可能被节流，兜底避免拖拽状态卡住。
    setTimeout(finish, 240);
  });
}

function onWindowPointerUp(event: PointerEvent): void {
  const state = drag;
  if (!state || event.pointerId !== state.pointerId) return;
  pointerX = event.clientX;
  pointerY = event.clientY;
  applyPlacementFromPointer();
  const placement = dragPlacement.value;
  const overLane = laneKeyAt(event.clientX, event.clientY);
  const targetLane = placement
    ? lanes.value.find((lane) => lane.key === placement.laneKey)
    : null;
  drag = null;
  if (!state.active) {
    cleanupDrag(state);
    return;
  }
  lastDragEnd = Date.now();
  if (!placement || !overLane || !targetLane) {
    cleanupDrag(state);
    return;
  }
  const ids = targetLane.cards
    .map((card) => card.note.id)
    .filter((id) => id !== state.noteId);
  const insertIndex = Math.max(0, Math.min(placement.index, ids.length));
  ids.splice(insertIndex, 0, state.noteId);
  const targetKey = targetLane.key;

  void (async () => {
    await nextTick();
    await settleGhost(state);
    if (targetKey !== state.fromKey) {
      await store.moveNoteGroup(state.noteId, targetLane.id);
    }
    await store.reorderNotes(
      ids.map((id, sortOrder) => ({ id, sort_order: sortOrder })),
    );
    cleanupDrag(state);
    await nextTick();
    boardEl.value
      ?.querySelector<HTMLElement>(`[data-note-id="${state.noteId}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  })();
}

function onWindowPointerCancel(event: PointerEvent): void {
  const state = drag;
  if (!state || event.pointerId !== state.pointerId) return;
  drag = null;
  cleanupDrag(state);
}

function onCardClick(note: NoteRow): void {
  if (Date.now() - lastDragEnd < DRAG_CLICK_GUARD) return;
  store.selectNote(note.id);
}

function onCardDoubleClick(note: NoteRow): void {
  if (Date.now() - lastDragEnd < DRAG_CLICK_GUARD) return;
  store.selectNote(note.id);
  editorOpen.value = true;
}

function onCardEnter(note: NoteRow): void {
  store.selectNote(note.id);
  editorOpen.value = true;
}

function closeEditor(): void {
  editorOpen.value = false;
}

function onGlobalPointer(event: MouseEvent): void {
  if (groupMenu.value) {
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.note-group-menu')) groupMenu.value = null;
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') groupMenu.value = null;
}

onMounted(async () => {
  if (!notesEnabled.value) {
    void router.replace('/quests');
    return;
  }
  window.addEventListener('click', onGlobalPointer);
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('pointermove', onWindowPointerMove);
  window.addEventListener('pointerup', onWindowPointerUp);
  window.addEventListener('pointercancel', onWindowPointerCancel);
  await store.load();
  // 看板一次展示全部分组，旧的单组筛选不再参与页面逻辑，归一到「全部」。
  store.setGroupFilter('all');
  unsubscribeNotes = await listenNotesChanged((source) => {
    if (source === 'main') return;
    void store.refresh();
  });
  if (route.query.new === '1') {
    await newNote(null);
    void router.replace({ path: '/notes' });
    return;
  }
  await selectRouteNote();
});

async function selectRouteNote(): Promise<void> {
  const noteId = route.query.note;
  if (typeof noteId !== 'string' || !noteId) return;
  if (!store.notes.some((note) => note.id === noteId)) {
    // 从切换器新建便签后，DB 已写入但主窗列表可能还没刷新完。
    await store.refresh();
  }
  if (!store.notes.some((note) => note.id === noteId)) return;
  store.selectNote(noteId);
  editorOpen.value = true;
  // 清掉查询参数，下一次从切换器打开同一便签时仍能触发选择。
  void router.replace({ path: '/notes' });
}

watch(
  () => route.query.note,
  () => {
    void selectRouteNote();
  },
);

watch(lanes, (list) => {
  if (
    focusedLaneKey.value &&
    !list.some((lane) => lane.key === focusedLaneKey.value)
  ) {
    focusedLaneKey.value = null;
  }
});

// 换分组/切视图后画布会重建，清掉旧的框选和菜单。
watch(focusedLaneKey, () => {
  selectionMenu.value = null;
  stackMenu.value = null;
  stackRenameId.value = null;
  selectedIds.value = [];
});

// 搜索会过滤掉画布上的便签，框选状态同步清空，避免菜单指向被隐藏的卡片。
watch(query, () => {
  selectionMenu.value = null;
  stackMenu.value = null;
  selectedIds.value = [];
  freeCanvasRef.value?.clearSelection();
});

onUnmounted(() => {
  drag = null;
  stopBoardAutoScroll();
  void store.flush();
  unsubscribeNotes?.();
  window.removeEventListener('click', onGlobalPointer);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('pointermove', onWindowPointerMove);
  window.removeEventListener('pointerup', onWindowPointerUp);
  window.removeEventListener('pointercancel', onWindowPointerCancel);
});
</script>

<template>
  <div class="notes-page">
    <div class="notes-toolbar">
      <div class="notes-search">
        <PixelIcon
          class="notes-search-icon"
          name="search"
          :size="15"
          aria-hidden="true"
        />
        <input
          v-model="query"
          class="text-input notes-search-input"
          type="search"
          :placeholder="t('note.searchPlaceholder')"
          :aria-label="t('note.searchAria')"
          autocomplete="off"
          spellcheck="false"
          @keydown.esc="clearSearch"
        />
        <button
          v-if="query"
          type="button"
          class="notes-search-clear"
          :aria-label="t('note.searchClear')"
          :title="t('note.searchClear')"
          @click="clearSearch"
        >
          <PixelIcon name="close" :size="12" aria-hidden="true" />
        </button>
      </div>
      <PixelButton variant="ghost" size="sm" @click="openCreateGroup">
        <PixelIcon name="plus" :size="14" aria-hidden="true" />
        {{ t('note.groupNew') }}
      </PixelButton>
      <PixelButton size="sm" @click="newNoteFromToolbar">
        <PixelIcon name="plus" :size="14" aria-hidden="true" />
        {{ t('note.new') }}
      </PixelButton>
      <button
        v-if="focusedLane"
        type="button"
        class="notes-icon-btn"
        :aria-label="
          isCanvasMode ? t('note.switchToBoard') : t('note.switchToCanvas')
        "
        :title="
          isCanvasMode ? t('note.switchToBoard') : t('note.switchToCanvas')
        "
        @click="toggleViewMode"
      >
        <PixelIcon
          :name="isCanvasMode ? 'board' : 'note'"
          :size="16"
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        class="notes-icon-btn"
        :aria-label="t('note.desktop')"
        :title="t('note.desktop')"
        @click="openDesktopNote"
      >
        <PixelIcon name="float" :size="16" aria-hidden="true" />
      </button>
    </div>

    <div
      ref="boardEl"
      class="notes-board page-scroll"
      :class="{ 'is-dragging': dragNoteId !== null, 'is-canvas': isCanvasMode }"
      @click.self="store.selectNote(null)"
    >
      <p v-if="store.error" class="note-error" role="alert">
        {{ store.error }}
      </p>
      <p v-if="searching && searchResultCount === 0" class="note-search-empty">
        {{ t('note.searchEmpty', { query: query.trim() }) }}
      </p>
      <div
        class="notes-grid"
        :class="{ 'is-focused': focusedLaneKey, 'is-canvas': isCanvasMode }"
      >
        <section
          v-for="lane in boardLanes"
          :key="lane.key"
          class="note-lane"
          :class="{ 'note-lane-canvas': isCanvasMode }"
          :data-lane-key="lane.key"
        >
          <header class="note-lane-head">
            <button
              type="button"
              class="note-lane-title"
              :class="{ 'is-focused': focusedLaneKey === lane.key }"
              :aria-pressed="focusedLaneKey === lane.key"
              :title="lane.name"
              @click="toggleLaneFocus(lane.key)"
              @contextmenu.prevent="openLaneMenu(lane, $event)"
            >
              {{ lane.name }}
            </button>
            <span class="note-lane-rule" aria-hidden="true" />
            <div class="note-lane-tools">
              <button
                v-if="lane.cards.length > 0"
                type="button"
                class="note-lane-tool"
                :aria-label="t('note.laneAdd', { name: lane.name })"
                :title="t('note.laneAdd', { name: lane.name })"
                @click="newNote(lane.id)"
              >
                <PixelIcon name="plus" :size="14" aria-hidden="true" />
              </button>
              <button
                v-if="lane.id"
                type="button"
                class="note-lane-tool"
                :aria-label="t('note.laneMenu')"
                :title="t('note.laneMenu')"
                @click.stop="
                  openGroupMenuFromButton(lane.id, lane.name, $event)
                "
              >
                <PixelIcon name="more" :size="14" aria-hidden="true" />
              </button>
            </div>
          </header>

          <NoteFreeCanvas
            v-if="isCanvasMode"
            :ref="setFreeCanvasRef"
            :cards="canvasCards"
            :active-note-id="store.activeNoteId"
            :stacks="laneStacks"
            @select="onCanvasSelect"
            @edit="onCanvasEdit"
            @menu="onCanvasMenu"
            @place="onCanvasPlace"
            @resize="onCanvasResize"
            @create="newNote(lane.id)"
            @selection="onCanvasSelection"
            @selection-menu="onCanvasSelectionMenu"
            @expand-stack="expandCanvasStack"
            @stack-menu="onCanvasStackMenu"
            @move-stack="onCanvasStackMove"
            @arrange="onCanvasArrange"
          />

          <TransitionGroup
            v-else
            tag="div"
            name="note-card"
            class="note-lane-cards"
          >
            <button
              v-for="card in lane.cards"
              :key="card.note.id"
              type="button"
              class="note-card"
              :class="{
                'is-active': card.note.id === store.activeNoteId,
                'is-dragging-card': dragNoteId === card.note.id,
              }"
              :style="cardStyle(card.note)"
              :aria-label="cardLabel(card)"
              :title="cardLabel(card)"
              :data-note-id="card.note.id"
              draggable="false"
              @pointerdown="onCardPointerDown(card.note, lane.key, $event)"
              @click="onCardClick(card.note)"
              @dblclick="onCardDoubleClick(card.note)"
              @keydown.enter.prevent="onCardEnter(card.note)"
              @contextmenu.prevent="openMenu(card.note, $event)"
            >
              <span v-if="card.preview.text" class="note-card-text">
                <template
                  v-for="(part, partIndex) in highlightParts(card.preview.text)"
                  :key="partIndex"
                >
                  <mark v-if="part.hit" class="note-card-hit">{{
                    part.text
                  }}</mark>
                  <template v-else>{{ part.text }}</template>
                </template>
              </span>
              <img
                v-else-if="card.preview.thumb"
                class="note-card-thumb"
                :src="card.preview.thumb"
                :alt="t('note.imagePreview')"
                draggable="false"
                decoding="async"
              />
              <span v-else-if="card.preview.images" class="note-card-image">
                <PixelIcon name="image" :size="16" aria-hidden="true" />
                {{ t('note.imagePreview') }}
              </span>
              <span v-else class="note-card-text is-empty">
                {{ t('note.empty') }}
              </span>
              <span class="note-card-time">{{
                formatTime(card.note.updated_at)
              }}</span>
            </button>

            <button
              v-if="lane.cards.length === 0"
              key="__empty"
              type="button"
              class="note-lane-add"
              :aria-label="t('note.laneAdd', { name: lane.name })"
              :title="t('note.laneAdd', { name: lane.name })"
              @click="newNote(lane.id)"
            >
              <PixelIcon name="plus" :size="20" aria-hidden="true" />
            </button>
          </TransitionGroup>
        </section>
      </div>
    </div>

    <div
      v-if="editorOpen && store.activeNote"
      ref="editorEl"
      class="note-editor-layer"
      role="dialog"
      aria-modal="true"
      :aria-label="t('note.editorLabel')"
      @click.self="closeEditor"
    >
      <div class="note-editor-dialog">
        <NoteCanvas
          :note="store.activeNote"
          closable
          @content="onCanvasContent"
          @flush="onCanvasFlush"
          @color="onCanvasColor"
          @remove="onCanvasRemove"
          @close="closeEditor"
        />
      </div>
    </div>

    <NoteCardMenu
      :menu="cardMenu"
      :groups="store.groups"
      :canvas="isCanvasMode"
      @close="cardMenu = null"
      @color="onCardMenuColor"
      @move="moveNote"
      @front="onCanvasFront"
      @back="onCanvasBack"
      @remove="removeNote"
    />

    <NoteSelectionMenu
      :menu="selectionMenu"
      :groups="store.groups"
      :current-group-id="focusedLane?.id ?? null"
      @close="selectionMenu = null"
      @color="applySelectionColor"
      @fold="foldCanvasSelection"
      @new-group="newGroupFromSelection"
      @move="moveSelection"
      @remove="removeSelection"
      @clear="clearCanvasSelection"
    />

    <Teleport to="body">
      <div
        v-if="groupMenu"
        class="ctx-menu note-group-menu"
        :style="{ left: `${groupMenu.x}px`, top: `${groupMenu.y}px` }"
        @mouseleave="groupMenu = null"
        @contextmenu.prevent
      >
        <button
          type="button"
          class="ctx-item"
          @click="openRenameGroup(groupMenu.id, groupMenu.name)"
        >
          {{ t('note.groupRename') }}
        </button>
        <div class="ctx-divider" />
        <button
          type="button"
          class="ctx-item is-danger"
          @click="removeGroup(groupMenu.id, groupMenu.name)"
        >
          {{ t('note.groupDelete') }}
        </button>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="stackMenu"
        class="ctx-menu note-stack-menu"
        :style="{ left: `${stackMenu.x}px`, top: `${stackMenu.y}px` }"
        @mouseleave="stackMenu = null"
        @contextmenu.prevent
      >
        <button
          type="button"
          class="ctx-item"
          @click="expandCanvasStack(stackMenu.id)"
        >
          {{ t('note.stackExpand') }}
        </button>
        <button
          type="button"
          class="ctx-item"
          @click="openStackRename(stackMenu.id)"
        >
          {{ t('note.stackRename') }}
        </button>
        <div class="ctx-divider" />
        <button
          type="button"
          class="ctx-item"
          @click="expandCanvasStack(stackMenu.id)"
        >
          {{ t('note.stackDelete') }}
        </button>
      </div>
    </Teleport>

    <PromptDialog
      :visible="groupDialog !== null"
      :title="
        groupDialog === 'create' ? t('note.groupNew') : t('note.groupRename')
      "
      :text-value="groupDraft"
      :placeholder="t('note.groupNamePlaceholder')"
      :confirm-text="t('common.save')"
      @close="closeGroupDialog"
      @confirm-text="confirmGroup"
    />

    <PromptDialog
      :visible="stackRenameId !== null"
      :title="t('note.stackRename')"
      :text-value="stackRenameDraft"
      :placeholder="t('note.stackNamePlaceholder')"
      allow-empty
      :confirm-text="t('common.save')"
      @close="closeStackRename"
      @confirm-text="confirmStackRename"
    />
  </div>
</template>

<style scoped>
.notes-page {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  height: 100%;
}

.notes-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: var(--ld-space-8);
  padding: var(--ld-space-12) var(--ld-space-28) 0;
}

.notes-search {
  position: relative;
  display: flex;
  flex: 0 1 320px;
  align-items: center;
  min-width: 0;
  margin-right: auto;
}

.notes-search-icon {
  position: absolute;
  left: var(--ld-space-10);
  background-color: var(--ld-muted);
  pointer-events: none;
}

.notes-search-input {
  flex: 1;
  height: 30px;
  min-width: 0;
  padding: 0 var(--ld-space-28);
  font-size: var(--ld-fs-caption);
  background-color: var(--ld-bg-alt);
  border-color: transparent;
}

.notes-search-input:hover {
  border-color: var(--ld-line);
}

.notes-search-input:focus {
  background-color: var(--ld-surface);
  border-color: var(--ld-accent);
}

.notes-search-input::-webkit-search-cancel-button {
  display: none;
}

.notes-search-clear {
  position: absolute;
  right: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  color: var(--ld-text-soft);
  background: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.notes-search-clear:hover {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
}

.notes-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  color: var(--ld-text-soft);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.notes-icon-btn:hover {
  color: var(--ld-ink);
  background-color: var(--ld-surface);
  border-color: var(--ld-line);
}

.notes-board {
  padding: var(--ld-space-10) var(--ld-space-28) var(--ld-space-40);
}

.notes-board.is-canvas {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: var(--ld-space-16);
}

.notes-grid.is-canvas {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0;
  align-items: stretch;
  min-height: 0;
}

.note-lane-canvas {
  display: flex;
  flex: 1;
  flex-direction: column;
  width: 100%;
  min-height: 0;
}

.note-lane-canvas .note-free {
  margin-top: var(--ld-space-10);
}

.note-error {
  margin: 0 0 var(--ld-space-12);
  font-size: var(--ld-fs-caption);
  color: var(--ld-danger-text);
}

.note-search-empty {
  margin: 0 0 var(--ld-space-12);
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
}

.notes-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(480px, 1fr));
  gap: var(--ld-space-32) var(--ld-space-28);
  align-items: start;
}

.notes-grid.is-focused {
  grid-template-columns: 1fr;
}

.note-lane {
  min-width: 0;
  padding: var(--ld-space-6) var(--ld-space-6) var(--ld-space-10);
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  transition:
    background-color var(--ld-dur-feedback) var(--ld-ease-feedback),
    border-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-lane-head {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
  min-height: var(--ld-space-24);
  padding: 0 var(--ld-space-2);
}

.note-lane-title {
  flex: none;
  max-width: 60%;
  margin: 0;
  padding: 0;
  overflow: hidden;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  line-height: 1.4;
  color: var(--ld-ink);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: transparent;
  border: 0;
  border-radius: 0;
  cursor: pointer;
}

.note-lane-title:hover {
  color: var(--ld-accent-dark);
}

.note-lane-title.is-focused {
  color: var(--ld-accent-dark);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.note-lane-title:focus-visible {
  outline: 2px solid var(--ld-accent);
  outline-offset: 2px;
}

.note-lane-rule {
  position: relative;
  flex: 1;
  height: 1px;
  background-color: var(--ld-line);
}

.note-lane-rule::after {
  position: absolute;
  top: 50%;
  right: 0;
  width: 0;
  height: 0;
  content: '';
  border-top: 3px solid transparent;
  border-bottom: 3px solid transparent;
  border-left: 5px solid var(--ld-line);
  transform: translateY(-50%);
}

.note-lane-tools {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--ld-space-2);
  opacity: 0;
  transition: opacity var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-lane:hover .note-lane-tools,
.note-lane:focus-within .note-lane-tools {
  opacity: 1;
}

.note-lane-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  color: var(--ld-text-soft);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.note-lane-tool:hover {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
}

.note-lane-cards {
  display: flex;
  align-items: stretch;
  gap: var(--ld-space-10);
  min-height: 168px;
  margin-top: var(--ld-space-10);
  padding: var(--ld-space-2) var(--ld-space-2) var(--ld-space-8);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-color: var(--ld-line) transparent;
  scrollbar-width: thin;
}

.note-lane-cards::-webkit-scrollbar {
  height: 6px;
}

.note-lane-cards::-webkit-scrollbar-thumb {
  background-color: var(--ld-line);
  border-radius: 3px;
}

.note-lane-cards::-webkit-scrollbar-track {
  background: transparent;
}

.note-card {
  position: relative;
  display: flex;
  flex: none;
  flex-direction: column;
  width: 152px;
  height: 152px;
  padding: var(--ld-space-12);
  margin: 0;
  overflow: hidden;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  text-align: left;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 0;
  box-shadow: 0 2px 6px var(--ld-shadow);
  cursor: grab;
  user-select: none;
  transition:
    transform var(--ld-dur-feedback) var(--ld-ease-feedback),
    box-shadow var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 14px var(--ld-shadow);
}

.note-card.is-active {
  box-shadow:
    inset 0 0 0 2px var(--ld-ink),
    0 2px 6px var(--ld-shadow);
}

.note-card:focus-visible {
  outline: 2px solid var(--ld-ink);
  outline-offset: -2px;
}

.notes-board.is-dragging .note-card:hover {
  transform: none;
}

.notes-board.is-dragging .note-card.is-active {
  box-shadow: 0 2px 6px var(--ld-shadow);
}

.note-card.is-dragging-card {
  opacity: 0;
  pointer-events: none;
}

.note-card-move {
  transition: transform 190ms var(--ld-ease-feedback);
}

.note-card-leave-active {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
}

.note-card-text {
  display: -webkit-box;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  line-height: 1.55;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 5;
}

.note-card-text.is-empty {
  opacity: 0.55;
}

.note-card-hit {
  font-weight: 700;
  color: inherit;
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 2px;
  background: transparent;
}

.note-card-thumb {
  flex: 1;
  width: 100%;
  min-height: 0;
  object-fit: cover;
  background-color: rgba(255, 253, 247, 0.36);
  border-radius: 0;
}

.note-card-image {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 6px;
  opacity: 0.72;
}

.note-card-image :deep(.pxi) {
  background-color: currentColor;
}

.note-card-time {
  flex: none;
  margin-top: var(--ld-space-6);
  font-size: var(--ld-fs-micro);
  line-height: 1.4;
  text-align: right;
  opacity: 0.55;
  font-variant-numeric: tabular-nums;
}

.note-lane-add {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 152px;
  height: 152px;
  padding: 0;
  color: var(--ld-text-soft);
  background: transparent;
  border: 1px dashed var(--ld-line);
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.note-lane-add:hover {
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.note-lane-add:focus-visible {
  outline-offset: -3px;
}

.note-card-ghost {
  position: fixed;
  z-index: 520;
  margin: 0;
  pointer-events: none;
  cursor: grabbing;
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

:global(body.is-note-dragging),
:global(body.is-note-dragging *) {
  cursor: grabbing !important;
}

.note-editor-layer {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--ld-space-40) var(--ld-space-24);
  background-color: var(--ld-mask);
  animation: note-layer-in 160ms var(--ld-ease-arrive) both;
}

.note-editor-dialog {
  position: relative;
  width: min(860px, 100%);
  height: min(680px, 100%);
  animation: note-dialog-in 180ms var(--ld-ease-arrive);
}

.note-group-menu {
  position: fixed;
  z-index: 460;
  min-width: 150px;
}

@keyframes note-layer-in {
  from {
    opacity: 0;
  }
}

@keyframes note-dialog-in {
  from {
    opacity: 0;
    transform: translateY(-8px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .note-editor-layer,
  .note-editor-dialog {
    animation: none;
  }

  .note-card {
    transition: none;
  }
}
</style>
