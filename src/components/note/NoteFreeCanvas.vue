<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import type { NoteRow } from '@/data/rows';
import { noteColorSpec } from '@/domain/note';
import { useI18n } from '@/i18n';
import type { NoteCanvasStack } from '@/platform/noteStacks';

interface FreeCanvasCard {
  note: NoteRow;
  /** 已清洗的便签 HTML，按原始富文本渲染 */
  html: string;
  label: string;
  time: string;
}

const props = defineProps<{
  cards: FreeCanvasCard[];
  activeNoteId: string | null;
  /** 当前分组里已折叠的便签堆 */
  stacks: NoteCanvasStack[];
}>();

const emit = defineEmits<{
  select: [noteId: string | null];
  edit: [noteId: string];
  menu: [note: NoteRow, event: MouseEvent];
  place: [items: Array<{ id: string; x: number; y: number }>];
  resize: [items: Array<{ id: string; x: number; y: number; width: number }>];
  create: [];
  selection: [noteIds: string[]];
  selectionMenu: [noteIds: string[], event: MouseEvent];
  expandStack: [stackId: string];
  stackMenu: [stack: NoteCanvasStack, event: MouseEvent];
  moveStack: [
    payload: {
      id: string;
      x: number;
      y: number;
      placements: Array<{ id: string; x: number; y: number }>;
    },
  ];
  arrange: [
    payload: {
      placements: Array<{ id: string; x: number; y: number }>;
      stacks: Array<{ id: string; x: number; y: number }>;
    },
  ];
}>();

const { t } = useI18n();

const PAD = 48;
const GAP = 24;
const CARD_MAX_WIDTH = 300;
const RESIZE_MIN_WIDTH = 160;
const RESIZE_MAX_WIDTH = 720;
const RESIZE_SLOP = 2;
const COLUMN_STEP = CARD_MAX_WIDTH + GAP;
const MAX_COLUMNS = 4;
/** 自动整理时每列至少保留的阅读宽度，以及最多排出的列数。 */
const ARRANGE_MIN_COLUMN = 220;
const ARRANGE_MAX_COLUMNS = 8;
const ARRANGE_ROW_BAND = 48;
/** 折叠堆右下有两层 10px 投影，排版时给它们留出间距。 */
const STACK_SHADOW_EXTENT = 10;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 1.15;
const WHEEL_ZOOM = 0.0015;
const DRAG_SLOP = 4;
const CLICK_GUARD = 280;

const viewportEl = ref<HTMLElement | null>(null);
const stageEl = ref<HTMLElement | null>(null);
const rootEl = ref<HTMLElement | null>(null);
const zoom = ref(1);
const panning = ref(false);
const draggingId = ref<string | null>(null);
const resizingId = ref<string | null>(null);
const spaceHeld = ref(false);
const hovering = ref(false);
const selectedIds = ref<string[]>([]);
const marquee = ref<{
  left: number;
  top: number;
  width: number;
  height: number;
} | null>(null);
const viewportSize = reactive({ w: 0, h: 0 });
const cardSizes = reactive<Record<string, { w: number; h: number }>>({});
const dragPositions = reactive<Record<string, { x: number; y: number }>>({});
const stackPositions = reactive<Record<string, { x: number; y: number }>>({});
const resizePreviews = reactive<
  Record<string, { x: number; y: number; width: number }>
>({});

const selectedSet = computed(() => new Set(selectedIds.value));

/** 被折叠起来的便签仍然留在 DOM 里量尺寸，但不参与框选和渲染。 */
const stackedIds = computed(
  () => new Set(props.stacks.flatMap((stack) => stack.noteIds)),
);

interface CardDrag {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
}

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  scrollLeft: number;
  scrollTop: number;
}

interface CardResize {
  id: string;
  pointerId: number;
  side: 'left' | 'right';
  startX: number;
  startWidth: number;
  originX: number;
  originY: number;
  moved: boolean;
}

/** 空白处左键拉出的框选；baseIds 是按住 Shift 时保留的旧选区。 */
interface MarqueeState {
  pointerId: number;
  startX: number;
  startY: number;
  rootRect: DOMRect;
  baseIds: string[];
  moved: boolean;
}

interface StackDrag {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  members: Array<{ id: string; x: number; y: number }>;
  element: HTMLElement | null;
  moved: boolean;
}

let drag: CardDrag | null = null;
let resizing: CardResize | null = null;
let pan: PanState | null = null;
let marqueeState: MarqueeState | null = null;
let stackDrag: StackDrag | null = null;
let lastStackDragEnd = 0;
let resizeObserver: ResizeObserver | null = null;
let viewportObserver: ResizeObserver | null = null;
let autoPlaceFrame = 0;
let lastDragEnd = 0;
const observed = new Map<string, HTMLElement>();

const columnCount = computed(() => {
  const width = viewportSize.w || 1200;
  const fit = Math.floor((width - PAD * 2 + GAP) / COLUMN_STEP);
  return Math.max(1, Math.min(MAX_COLUMNS, fit));
});

function hasPosition(note: NoteRow): boolean {
  return note.pos_x !== null && note.pos_y !== null;
}

function fallbackPosition(index: number): { x: number; y: number } {
  const count = columnCount.value;
  const column = index % count;
  const row = Math.floor(index / count);
  return {
    x: PAD + column * COLUMN_STEP,
    y: PAD + row * 260,
  };
}

function positionOf(
  card: FreeCanvasCard,
  index: number,
): { x: number; y: number } {
  const dragged = dragPositions[card.note.id];
  if (dragged) return dragged;
  if (hasPosition(card.note)) {
    return { x: card.note.pos_x ?? PAD, y: card.note.pos_y ?? PAD };
  }
  return fallbackPosition(index);
}

function cardStyle(
  card: FreeCanvasCard,
  index: number,
): Record<string, string | undefined> {
  const spec = noteColorSpec(card.note.color);
  const preview = resizePreviews[card.note.id];
  const position = preview ?? positionOf(card, index);
  const width = preview?.width ?? card.note.width ?? null;
  return {
    left: `${Math.round(position.x)}px`,
    top: `${Math.round(position.y)}px`,
    width: width && width > 0 ? `${Math.round(width)}px` : undefined,
    // 有手动宽度时不再受「按内容最多 300px」的限制。
    maxWidth: width && width > 0 ? 'none' : undefined,
    zIndex: String(
      draggingId.value === card.note.id || resizingId.value === card.note.id
        ? 100000
        : (card.note.z_index ?? 0),
    ),
    backgroundColor: spec.bg,
    color: spec.ink,
  };
}

function measuredSize(id: string): { w: number; h: number } {
  return cardSizes[id] ?? { w: 220, h: 140 };
}

const stageWidth = computed(() => {
  // 减 2px 抵消 viewport 边框/取整，内容放得下时不出现多余的横向滚动条。
  let max = Math.max(320, viewportSize.w - 2);
  props.cards.forEach((card, index) => {
    const position = positionOf(card, index);
    max = Math.max(max, position.x + measuredSize(card.note.id).w + PAD);
  });
  return Math.round(max);
});

const stageHeight = computed(() => {
  let max = Math.max(240, viewportSize.h - 2);
  props.cards.forEach((card, index) => {
    const position = positionOf(card, index);
    max = Math.max(max, position.y + measuredSize(card.note.id).h + PAD);
  });
  return Math.round(max);
});

const spaceStyle = computed(() => ({
  width: `${Math.round(stageWidth.value * zoom.value)}px`,
  height: `${Math.round(stageHeight.value * zoom.value)}px`,
}));

const stageStyle = computed(() => ({
  width: `${stageWidth.value}px`,
  height: `${stageHeight.value}px`,
  transform: `scale(${zoom.value})`,
}));

const zoomLabel = computed(() => `${Math.round(zoom.value * 100)}%`);

function measureElement(element: HTMLElement): void {
  const id = element.dataset.freeNoteId;
  if (!id) return;
  cardSizes[id] = { w: element.offsetWidth, h: element.offsetHeight };
}

function measureViewport(): void {
  const viewport = viewportEl.value;
  if (!viewport) return;
  viewportSize.w = viewport.clientWidth;
  viewportSize.h = viewport.clientHeight;
}

function syncObservedCards(): void {
  const stage = stageEl.value;
  if (!stage) return;
  const alive = new Set(props.cards.map((card) => card.note.id));
  for (const [id, element] of observed) {
    if (!alive.has(id) || !element.isConnected) {
      resizeObserver?.unobserve(element);
      observed.delete(id);
      delete cardSizes[id];
      delete dragPositions[id];
      delete resizePreviews[id];
    }
  }
  stage
    .querySelectorAll<HTMLElement>('[data-free-note-id]')
    .forEach((element) => {
      const id = element.dataset.freeNoteId;
      if (!id) return;
      measureElement(element);
      if (!observed.has(id)) {
        observed.set(id, element);
        resizeObserver?.observe(element);
      }
    });
}

function runAutoPlace(): void {
  const missing = props.cards.filter(
    (card) => !hasPosition(card.note) && !dragPositions[card.note.id],
  );
  if (missing.length === 0) return;

  let baseY = PAD;
  for (const card of props.cards) {
    if (!hasPosition(card.note)) continue;
    baseY = Math.max(
      baseY,
      (card.note.pos_y ?? PAD) + measuredSize(card.note.id).h + GAP,
    );
  }

  const columns = Array.from(
    { length: columnCount.value },
    (_, index) => PAD + index * COLUMN_STEP,
  );
  const bottoms = columns.map(() => baseY);
  const items: Array<{ id: string; x: number; y: number }> = [];
  for (const card of missing) {
    let column = 0;
    for (let index = 1; index < bottoms.length; index += 1) {
      if ((bottoms[index] ?? 0) < (bottoms[column] ?? 0)) column = index;
    }
    const y = bottoms[column] ?? PAD;
    items.push({
      id: card.note.id,
      x: columns[column] ?? PAD,
      y,
    });
    bottoms[column] = y + measuredSize(card.note.id).h + GAP;
  }
  if (items.length > 0) emit('place', items);
}

function scheduleAutoPlace(): void {
  if (autoPlaceFrame) return;
  autoPlaceFrame = requestAnimationFrame(() => {
    autoPlaceFrame = 0;
    runAutoPlace();
  });
}

watch(
  () => props.cards.map((card) => card.note.id).join('|'),
  async () => {
    await nextTick();
    syncObservedCards();
    scheduleAutoPlace();
  },
);

// 位置/宽度写回后清掉临时预览，避免旧尺寸闪一帧。
watch(
  () =>
    props.cards
      .map(
        (card) =>
          `${card.note.id}:${card.note.pos_x ?? ''}:${card.note.pos_y ?? ''}:${
            card.note.width ?? ''
          }`,
      )
      .join('|'),
  () => {
    for (const [id, position] of Object.entries(dragPositions)) {
      const card = props.cards.find((item) => item.note.id === id);
      if (
        !card ||
        (card.note.pos_x === Math.round(position.x) &&
          card.note.pos_y === Math.round(position.y))
      ) {
        delete dragPositions[id];
      }
    }
    for (const [id, preview] of Object.entries(resizePreviews)) {
      const card = props.cards.find((item) => item.note.id === id);
      if (
        !card ||
        (card.note.pos_x === Math.round(preview.x) &&
          card.note.pos_y === Math.round(preview.y) &&
          card.note.width === Math.round(preview.width))
      ) {
        delete resizePreviews[id];
      }
    }
  },
);

// 折叠堆拖动落库后清掉预览，避免和真实坐标闪一帧。
watch(
  () =>
    props.stacks.map((stack) => `${stack.id}:${stack.x}:${stack.y}`).join('|'),
  () => {
    for (const [id, position] of Object.entries(stackPositions)) {
      const stack = props.stacks.find((item) => item.id === id);
      if (
        !stack ||
        (stack.x === Math.round(position.x) &&
          stack.y === Math.round(position.y))
      ) {
        delete stackPositions[id];
      }
    }
  },
);

// 便签被删掉或移出分组后，框选里不能留下已不存在的 id。
watch(
  () => props.cards.map((card) => card.note.id).join('|'),
  () => {
    if (selectedIds.value.length === 0) return;
    const alive = new Set(props.cards.map((card) => card.note.id));
    const next = selectedIds.value.filter((id) => alive.has(id));
    if (next.length !== selectedIds.value.length) setSelected(next);
  },
);

function zoomAt(clientX: number, clientY: number, target: number): void {
  const viewport = viewportEl.value;
  if (!viewport) return;
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, target));
  if (Math.abs(next - zoom.value) < 0.001) return;
  const rect = viewport.getBoundingClientRect();
  const offsetX = clientX - rect.left;
  const offsetY = clientY - rect.top;
  const stageX = (viewport.scrollLeft + offsetX) / zoom.value;
  const stageY = (viewport.scrollTop + offsetY) / zoom.value;
  zoom.value = next;
  void nextTick(() => {
    viewport.scrollLeft = stageX * next - offsetX;
    viewport.scrollTop = stageY * next - offsetY;
  });
}

function zoomBy(factor: number): void {
  const viewport = viewportEl.value;
  if (!viewport) return;
  const rect = viewport.getBoundingClientRect();
  zoomAt(
    rect.left + rect.width / 2,
    rect.top + rect.height / 2,
    zoom.value * factor,
  );
}

function resetZoom(): void {
  zoomBy(1 / zoom.value);
}

function onWheel(event: WheelEvent): void {
  const factor = Math.exp(-event.deltaY * WHEEL_ZOOM);
  zoomAt(event.clientX, event.clientY, zoom.value * factor);
}

function setSelected(ids: string[]): void {
  const unique = Array.from(new Set(ids));
  const current = selectedIds.value;
  if (
    unique.length === current.length &&
    unique.every((id, index) => id === current[index])
  ) {
    return;
  }
  selectedIds.value = unique;
  emit('selection', unique);
}

function clearSelection(): void {
  setSelected([]);
}

/** 空格/中键拖拽平移；框选改成左键后平移不再抢左键。 */
function startPan(event: PointerEvent): void {
  const viewport = viewportEl.value;
  if (!viewport) return;
  event.preventDefault();
  event.stopPropagation();
  pan = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    scrollLeft: viewport.scrollLeft,
    scrollTop: viewport.scrollTop,
  };
  panning.value = true;
  try {
    viewport.setPointerCapture(event.pointerId);
  } catch {
    // 合成事件没有指针捕获也能靠 window 监听完成拖动。
  }
}

function onBackgroundPointerDown(event: PointerEvent): void {
  if (event.button === 1 || (event.button === 0 && spaceHeld.value)) {
    startPan(event);
    return;
  }
  if (event.button !== 0) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest(
      '[data-free-note-id], .note-free-stack, .note-free-zoom, .note-free-empty',
    )
  ) {
    return;
  }
  const root = rootEl.value;
  const viewport = viewportEl.value;
  if (!root || !viewport) return;
  event.preventDefault();
  const baseIds = event.shiftKey ? selectedIds.value.slice() : [];
  if (!event.shiftKey) clearSelection();
  marqueeState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    rootRect: root.getBoundingClientRect(),
    baseIds,
    moved: false,
  };
  try {
    viewport.setPointerCapture(event.pointerId);
  } catch {
    // 指针捕获失败时仍靠 window 监听。
  }
}

function cardsInMarquee(box: {
  left: number;
  top: number;
  width: number;
  height: number;
}): string[] {
  const stage = stageEl.value;
  if (!stage) return [];
  const left = box.left;
  const top = box.top;
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const hits: string[] = [];
  stage
    .querySelectorAll<HTMLElement>('[data-free-note-id]')
    .forEach((element) => {
      const id = element.dataset.freeNoteId;
      if (!id || stackedIds.value.has(id)) return;
      const rect = element.getBoundingClientRect();
      if (
        rect.right >= left &&
        rect.left <= right &&
        rect.bottom >= top &&
        rect.top <= bottom
      ) {
        hits.push(id);
      }
    });
  return hits;
}

function updateMarquee(state: MarqueeState, event: PointerEvent): void {
  const dx = event.clientX - state.startX;
  const dy = event.clientY - state.startY;
  if (!state.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
  state.moved = true;
  const startX = state.startX - state.rootRect.left;
  const startY = state.startY - state.rootRect.top;
  const x = event.clientX - state.rootRect.left;
  const y = event.clientY - state.rootRect.top;
  const box = {
    left: Math.min(startX, x),
    top: Math.min(startY, y),
    width: Math.abs(x - startX),
    height: Math.abs(y - startY),
  };
  marquee.value = box;
  const hits = cardsInMarquee({
    left: state.rootRect.left + box.left,
    top: state.rootRect.top + box.top,
    width: box.width,
    height: box.height,
  });
  setSelected([...state.baseIds, ...hits]);
  event.preventDefault();
}

function finishMarquee(state: MarqueeState): void {
  marqueeState = null;
  marquee.value = null;
  try {
    viewportEl.value?.releasePointerCapture(state.pointerId);
  } catch {
    // 指针已被浏览器释放时忽略。
  }
  // 空白处点一下（没有拉框）就取消选中；Shift 点空白保留原选区。
  if (!state.moved && state.baseIds.length === 0) {
    clearSelection();
    emit('select', null);
  }
}

function onBackgroundContextMenu(event: MouseEvent): void {
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest(
      '[data-free-note-id], .note-free-stack, .note-free-zoom, .note-free-empty',
    )
  ) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  if (selectedIds.value.length === 0) return;
  emit('selectionMenu', selectedIds.value.slice(), event);
}

/** 把当前框选收成一叠：落点取选中便签的最左上角。 */
function foldSelection(): { noteIds: string[]; x: number; y: number } | null {
  const ids = selectedIds.value.slice();
  if (ids.length < 2) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  props.cards.forEach((card, index) => {
    if (!ids.includes(card.note.id)) return;
    const position = positionOf(card, index);
    left = Math.min(left, position.x);
    top = Math.min(top, position.y);
  });
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  clearSelection();
  return { noteIds: ids, x: Math.round(left), y: Math.round(top) };
}

function stackStyle(stack: NoteCanvasStack): Record<string, string | number> {
  const position = stackPositions[stack.id] ?? { x: stack.x, y: stack.y };
  return {
    left: `${Math.round(position.x)}px`,
    top: `${Math.round(position.y)}px`,
    zIndex: 100000,
  };
}

/** 堆的标题：自定义名称优先，否则用第一条成员便签的摘要。 */
function stackLabel(stack: NoteCanvasStack): string {
  const custom = stack.name?.trim();
  if (custom) return custom;
  const firstId = stack.noteIds[0];
  const card = firstId
    ? props.cards.find((item) => item.note.id === firstId)
    : null;
  return card?.label || t('note.stackCount', { count: stack.noteIds.length });
}

function onStackPointerDown(stack: NoteCanvasStack, event: PointerEvent): void {
  if (event.button === 1 || (event.button === 0 && spaceHeld.value)) {
    startPan(event);
    return;
  }
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const members: Array<{ id: string; x: number; y: number }> = [];
  props.cards.forEach((card, index) => {
    if (!stack.noteIds.includes(card.note.id)) return;
    const position = positionOf(card, index);
    members.push({ id: card.note.id, x: position.x, y: position.y });
  });
  const origin = stackPositions[stack.id] ?? { x: stack.x, y: stack.y };
  stackDrag = {
    id: stack.id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    originX: origin.x,
    originY: origin.y,
    members,
    element: event.currentTarget as HTMLElement,
    moved: false,
  };
  try {
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  } catch {
    // 忽略不支持指针捕获的环境。
  }
}

function onStackClick(stack: NoteCanvasStack): void {
  if (Date.now() - lastStackDragEnd < CLICK_GUARD) return;
  emit('expandStack', stack.id);
}

function onStackMenu(stack: NoteCanvasStack, event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  emit('stackMenu', stack, event);
}

function onCardPointerDown(
  card: FreeCanvasCard,
  index: number,
  event: PointerEvent,
): void {
  if (event.button === 1 || (event.button === 0 && spaceHeld.value)) {
    startPan(event);
    return;
  }
  if (event.button !== 0) return;
  event.stopPropagation();
  if (selectedIds.value.length > 0) clearSelection();
  emit('select', card.note.id);
  const position = positionOf(card, index);
  draggingId.value = card.note.id;
  drag = {
    id: card.note.id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    originX: position.x,
    originY: position.y,
    moved: false,
  };
  try {
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  } catch {
    // 忽略不支持指针捕获的环境。
  }
}

/** 按住左右边框拖宽度：另一边保持不动，正文随宽度实时重排。 */
function onResizePointerDown(
  card: FreeCanvasCard,
  index: number,
  side: 'left' | 'right',
  event: PointerEvent,
): void {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  emit('select', card.note.id);
  const position = positionOf(card, index);
  const width = card.note.width ?? measuredSize(card.note.id).w;
  resizingId.value = card.note.id;
  resizePreviews[card.note.id] = { x: position.x, y: position.y, width };
  resizing = {
    id: card.note.id,
    pointerId: event.pointerId,
    side,
    startX: event.clientX,
    startWidth: width,
    originX: position.x,
    originY: position.y,
    moved: false,
  };
  try {
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  } catch {
    // 忽略不支持指针捕获的环境。
  }
}

function updateResize(state: CardResize, event: PointerEvent): void {
  const dx = (event.clientX - state.startX) / zoom.value;
  if (!state.moved && Math.abs(dx) < RESIZE_SLOP) return;
  state.moved = true;
  const raw =
    state.side === 'right' ? state.startWidth + dx : state.startWidth - dx;
  let width = Math.round(
    Math.min(RESIZE_MAX_WIDTH, Math.max(RESIZE_MIN_WIDTH, raw)),
  );
  let x =
    state.side === 'left'
      ? state.originX + state.startWidth - width
      : state.originX;
  // 向左拖到画布边缘时收住宽度，防止便签跑到负坐标。
  if (x < 8) {
    width = Math.max(RESIZE_MIN_WIDTH, width - (8 - x));
    x = 8;
  }
  resizePreviews[state.id] = { x, y: state.originY, width };
  event.preventDefault();
}

async function finishCardResize(state: CardResize): Promise<void> {
  const preview = resizePreviews[state.id];
  if (state.moved && preview) {
    lastDragEnd = Date.now();
    emit('resize', [
      {
        id: state.id,
        x: Math.round(preview.x),
        y: Math.round(preview.y),
        width: Math.round(preview.width),
      },
    ]);
  }
  // 等父组件把新尺寸写回便签行后再撤掉预览，避免闪回旧宽度。
  await nextTick();
  delete resizePreviews[state.id];
}

function onWindowPointerMove(event: PointerEvent): void {
  if (pan && event.pointerId === pan.pointerId) {
    const viewport = viewportEl.value;
    if (!viewport) return;
    viewport.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX);
    viewport.scrollTop = pan.scrollTop - (event.clientY - pan.startY);
    return;
  }
  if (marqueeState && event.pointerId === marqueeState.pointerId) {
    updateMarquee(marqueeState, event);
    return;
  }
  if (stackDrag && event.pointerId === stackDrag.pointerId) {
    const dx = (event.clientX - stackDrag.startX) / zoom.value;
    const dy = (event.clientY - stackDrag.startY) / zoom.value;
    if (!stackDrag.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    stackDrag.moved = true;
    stackPositions[stackDrag.id] = {
      x: Math.max(8, stackDrag.originX + dx),
      y: Math.max(8, stackDrag.originY + dy),
    };
    event.preventDefault();
    return;
  }
  if (resizing && event.pointerId === resizing.pointerId) {
    updateResize(resizing, event);
    return;
  }
  const state = drag;
  if (!state || event.pointerId !== state.pointerId) return;
  const dx = (event.clientX - state.startX) / zoom.value;
  const dy = (event.clientY - state.startY) / zoom.value;
  if (!state.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
  state.moved = true;
  dragPositions[state.id] = {
    x: Math.max(8, state.originX + dx),
    y: Math.max(8, state.originY + dy),
  };
  event.preventDefault();
}

async function finishCardDrag(state: CardDrag): Promise<void> {
  const position = dragPositions[state.id];
  if (state.moved && position) {
    lastDragEnd = Date.now();
    emit('place', [
      {
        id: state.id,
        x: Math.round(position.x),
        y: Math.round(position.y),
      },
    ]);
  }
  await nextTick();
}

function onWindowPointerUp(event: PointerEvent): void {
  if (pan && event.pointerId === pan.pointerId) {
    pan = null;
    panning.value = false;
    try {
      viewportEl.value?.releasePointerCapture(event.pointerId);
    } catch {
      // 指针已被浏览器释放时忽略。
    }
    return;
  }
  if (marqueeState && event.pointerId === marqueeState.pointerId) {
    finishMarquee(marqueeState);
    return;
  }
  if (stackDrag && event.pointerId === stackDrag.pointerId) {
    const state = stackDrag;
    stackDrag = null;
    const position = stackPositions[state.id];
    if (state.moved && position) {
      lastStackDragEnd = Date.now();
      const dx = Math.round(position.x - state.originX);
      const dy = Math.round(position.y - state.originY);
      emit('moveStack', {
        id: state.id,
        x: Math.round(position.x),
        y: Math.round(position.y),
        placements: state.members.map((member) => ({
          id: member.id,
          x: Math.round(member.x + dx),
          y: Math.round(member.y + dy),
        })),
      });
    } else {
      delete stackPositions[state.id];
    }
    try {
      state.element?.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略已释放的指针。
    }
    return;
  }
  const size = resizing;
  if (size && event.pointerId === size.pointerId) {
    resizing = null;
    resizingId.value = null;
    void finishCardResize(size);
    return;
  }
  const state = drag;
  if (!state || event.pointerId !== state.pointerId) return;
  drag = null;
  draggingId.value = null;
  void finishCardDrag(state);
}

function onWindowPointerCancel(event: PointerEvent): void {
  if (pan && event.pointerId === pan.pointerId) {
    pan = null;
    panning.value = false;
    return;
  }
  if (marqueeState && event.pointerId === marqueeState.pointerId) {
    marqueeState = null;
    marquee.value = null;
    return;
  }
  if (stackDrag && event.pointerId === stackDrag.pointerId) {
    delete stackPositions[stackDrag.id];
    stackDrag = null;
    return;
  }
  if (resizing && event.pointerId === resizing.pointerId) {
    delete resizePreviews[resizing.id];
    resizing = null;
    resizingId.value = null;
    return;
  }
  if (!drag || event.pointerId !== drag.pointerId) return;
  delete dragPositions[drag.id];
  drag = null;
  draggingId.value = null;
}

function onCardClick(card: FreeCanvasCard): void {
  if (Date.now() - lastDragEnd < CLICK_GUARD) return;
  emit('select', card.note.id);
}

function onCardDoubleClick(card: FreeCanvasCard): void {
  if (Date.now() - lastDragEnd < CLICK_GUARD) return;
  emit('select', card.note.id);
  emit('edit', card.note.id);
}

function onCardEnter(card: FreeCanvasCard): void {
  emit('select', card.note.id);
  emit('edit', card.note.id);
}

function onCardMenu(card: FreeCanvasCard, event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (selectedSet.value.has(card.note.id) && selectedIds.value.length > 1) {
    emit('selectionMenu', selectedIds.value.slice(), event);
    return;
  }
  clearSelection();
  emit('select', card.note.id);
  emit('menu', card.note, event);
}

/** 新建便签时优先落在当前视口中心，避免新卡片出现在画布外。 */
function suggestPosition(): { x: number; y: number } | null {
  const viewport = viewportEl.value;
  if (!viewport) return null;
  const rect = viewport.getBoundingClientRect();
  return {
    x: Math.max(
      PAD,
      (viewport.scrollLeft + rect.width / 2) / zoom.value - CARD_MAX_WIDTH / 2,
    ),
    y: Math.max(PAD, (viewport.scrollTop + rect.height / 2) / zoom.value - 90),
  };
}

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest('input, textarea, [contenteditable="true"]'))
  );
}

/** 空格按住 = 临时抓手；只在画布上悬停时拦掉页面滚动。 */
function onWindowKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && selectedIds.value.length > 0) {
    clearSelection();
    return;
  }
  if (event.code !== 'Space' || isTypingTarget(event.target)) return;
  spaceHeld.value = true;
  if (hovering.value) event.preventDefault();
}

function onWindowKeyUp(event: KeyboardEvent): void {
  if (event.code === 'Space') spaceHeld.value = false;
}

function onWindowBlur(): void {
  spaceHeld.value = false;
}

interface ArrangeItem {
  key: string;
  kind: 'card' | 'stack';
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 按选定的列数做等高错落排布，返回各列占用宽度与每个条目的新坐标。 */
function packArrangeColumns(
  ordered: ArrangeItem[],
  count: number,
): { width: number; positions: Map<string, { x: number; y: number }> } {
  const columns = Array.from({ length: count }, () => ({
    items: [] as ArrangeItem[],
    height: 0,
  }));
  for (const item of ordered) {
    let target = 0;
    for (let index = 1; index < columns.length; index += 1) {
      if ((columns[index]?.height ?? 0) < (columns[target]?.height ?? 0)) {
        target = index;
      }
    }
    const column = columns[target];
    if (!column) continue;
    column.items.push(item);
    column.height += item.h + GAP;
  }
  const widths = columns.map((column) =>
    column.items.reduce((max, item) => Math.max(max, item.w), 0),
  );
  const positions = new Map<string, { x: number; y: number }>();
  let x = PAD;
  columns.forEach((column, index) => {
    let y = PAD;
    for (const item of column.items) {
      positions.set(item.key, { x: Math.round(x), y: Math.round(y) });
      y += item.h + GAP;
    }
    x += (widths[index] ?? 0) + GAP;
  });
  const width =
    widths.reduce((sum, value) => sum + value, 0) + GAP * (count - 1);
  return { width, positions };
}

function measureStacks(): Map<string, { w: number; h: number }> {
  const sizes = new Map<string, { w: number; h: number }>();
  stageEl.value
    ?.querySelectorAll<HTMLElement>('.note-free-stack[data-free-stack-id]')
    .forEach((element) => {
      const id = element.dataset.freeStackId;
      if (!id) return;
      sizes.set(id, {
        w: element.offsetWidth + STACK_SHADOW_EXTENT,
        h: element.offsetHeight + STACK_SHADOW_EXTENT,
      });
    });
  return sizes;
}

/** 把当前画布的便签和折叠堆按阅读顺序重新排进若干列，消除互相遮挡。 */
function autoArrange(): void {
  if (props.cards.length === 0) return;
  syncObservedCards();
  const stackSizes = measureStacks();
  const items: ArrangeItem[] = [];
  props.cards.forEach((card, index) => {
    if (stackedIds.value.has(card.note.id)) return;
    const position = positionOf(card, index);
    const size = measuredSize(card.note.id);
    items.push({
      key: `card:${card.note.id}`,
      kind: 'card',
      x: position.x,
      y: position.y,
      w: Math.max(1, size.w),
      h: Math.max(1, size.h),
    });
  });
  props.stacks.forEach((stack) => {
    const position = stackPositions[stack.id] ?? { x: stack.x, y: stack.y };
    const size = stackSizes.get(stack.id) ?? {
      w: 232 + STACK_SHADOW_EXTENT,
      h: 48 + STACK_SHADOW_EXTENT,
    };
    items.push({
      key: `stack:${stack.id}`,
      kind: 'stack',
      x: position.x,
      y: position.y,
      w: Math.max(1, size.w),
      h: Math.max(1, size.h),
    });
  });
  if (items.length === 0) return;

  // 先按当前画面的从上到下、从左到右排阅读顺序，整理后不至于打乱相对位置。
  const ordered = items.slice().sort((a, b) => {
    const band =
      Math.round(a.y / ARRANGE_ROW_BAND) - Math.round(b.y / ARRANGE_ROW_BAND);
    if (band !== 0) return band;
    if (a.x !== b.x) return a.x - b.x;
    return a.y - b.y;
  });

  // 画布坐标不随缩放变化，可用当前视口折算可用的列宽。
  const viewportWidth = viewportSize.w || 1200;
  const availableWidth = Math.max(
    CARD_MAX_WIDTH,
    (viewportWidth - 2) / Math.max(zoom.value, 0.01) - PAD * 2,
  );
  const fitColumns = Math.max(
    1,
    Math.floor((availableWidth + GAP) / (ARRANGE_MIN_COLUMN + GAP)),
  );
  const maxColumns = Math.min(ordered.length, ARRANGE_MAX_COLUMNS, fitColumns);
  let layout = packArrangeColumns(ordered, maxColumns);
  for (let count = maxColumns - 1; count >= 1; count -= 1) {
    if (layout.width <= availableWidth + 1) break;
    layout = packArrangeColumns(ordered, count);
  }

  const placements: Array<{ id: string; x: number; y: number }> = [];
  const stackMoves: Array<{ id: string; x: number; y: number }> = [];
  for (const item of ordered) {
    const next = layout.positions.get(item.key);
    if (!next) continue;
    if (item.kind === 'card') {
      placements.push({
        id: item.key.slice('card:'.length),
        x: next.x,
        y: next.y,
      });
      continue;
    }
    const stack = props.stacks.find(
      (candidate) => `stack:${candidate.id}` === item.key,
    );
    if (!stack) continue;
    stackMoves.push({ id: stack.id, x: next.x, y: next.y });
    const current = stackPositions[stack.id] ?? { x: stack.x, y: stack.y };
    const dx = next.x - current.x;
    const dy = next.y - current.y;
    for (const noteId of stack.noteIds) {
      const cardIndex = props.cards.findIndex(
        (card) => card.note.id === noteId,
      );
      if (cardIndex < 0) continue;
      const card = props.cards[cardIndex];
      if (!card) continue;
      const old = positionOf(card, cardIndex);
      placements.push({
        id: noteId,
        x: Math.round(old.x + dx),
        y: Math.round(old.y + dy),
      });
    }
  }

  emit('arrange', { placements, stacks: stackMoves });
  const viewport = viewportEl.value;
  if (viewport) {
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
  }
}

defineExpose({ suggestPosition, foldSelection, clearSelection });

onMounted(async () => {
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        measureElement(entry.target as HTMLElement);
      }
    });
    viewportObserver = new ResizeObserver(() => measureViewport());
    if (viewportEl.value) viewportObserver.observe(viewportEl.value);
  }
  window.addEventListener('pointermove', onWindowPointerMove);
  window.addEventListener('pointerup', onWindowPointerUp);
  window.addEventListener('pointercancel', onWindowPointerCancel);
  window.addEventListener('keydown', onWindowKeyDown);
  window.addEventListener('keyup', onWindowKeyUp);
  window.addEventListener('blur', onWindowBlur);
  measureViewport();
  await nextTick();
  syncObservedCards();
  scheduleAutoPlace();
});

onBeforeUnmount(() => {
  if (autoPlaceFrame) cancelAnimationFrame(autoPlaceFrame);
  resizeObserver?.disconnect();
  resizeObserver = null;
  viewportObserver?.disconnect();
  viewportObserver = null;
  observed.clear();
  window.removeEventListener('pointermove', onWindowPointerMove);
  window.removeEventListener('pointerup', onWindowPointerUp);
  window.removeEventListener('pointercancel', onWindowPointerCancel);
  window.removeEventListener('keydown', onWindowKeyDown);
  window.removeEventListener('keyup', onWindowKeyUp);
  window.removeEventListener('blur', onWindowBlur);
});
</script>

<template>
  <div
    ref="rootEl"
    class="note-free"
    :class="{
      'is-panning': panning,
      'is-space': spaceHeld,
      'is-selecting': marquee !== null,
    }"
    @pointerenter="hovering = true"
    @pointerleave="hovering = false"
  >
    <div
      ref="viewportEl"
      class="note-free-viewport"
      @wheel.prevent="onWheel"
      @pointerdown="onBackgroundPointerDown"
      @contextmenu="onBackgroundContextMenu"
    >
      <div class="note-free-space" :style="spaceStyle">
        <div ref="stageEl" class="note-free-stage" :style="stageStyle">
          <div
            v-for="(card, index) in cards"
            :key="card.note.id"
            class="note-free-card"
            :class="{
              'is-active': card.note.id === activeNoteId,
              'is-selected': selectedSet.has(card.note.id),
              'is-stacked': stackedIds.has(card.note.id),
              'is-dragging': draggingId === card.note.id,
              'is-resizing': resizingId === card.note.id,
            }"
            :style="cardStyle(card, index)"
            role="button"
            tabindex="0"
            :aria-label="card.label"
            :title="card.label"
            :data-free-note-id="card.note.id"
            draggable="false"
            @dragstart.prevent
            @pointerdown="onCardPointerDown(card, index, $event)"
            @click="onCardClick(card)"
            @dblclick="onCardDoubleClick(card)"
            @keydown.enter.prevent="onCardEnter(card)"
            @contextmenu.prevent="onCardMenu(card, $event)"
          >
            <div
              class="note-free-body"
              :class="{ 'is-empty': !card.html }"
              :data-empty="t('note.empty')"
              v-html="card.html"
            />
            <span class="note-free-time">{{ card.time }}</span>
            <span
              class="note-free-grip is-left"
              aria-hidden="true"
              @pointerdown.stop.prevent="
                onResizePointerDown(card, index, 'left', $event)
              "
              @click.stop.prevent
              @dblclick.stop.prevent
              @contextmenu.stop.prevent
            />
            <span
              class="note-free-grip is-right"
              aria-hidden="true"
              @pointerdown.stop.prevent="
                onResizePointerDown(card, index, 'right', $event)
              "
              @click.stop.prevent
              @dblclick.stop.prevent
              @contextmenu.stop.prevent
            />
          </div>

          <button
            v-for="stack in stacks"
            :key="stack.id"
            type="button"
            class="note-free-stack"
            :style="stackStyle(stack)"
            :data-free-stack-id="stack.id"
            :title="`${stackLabel(stack)} · ${t('note.stackHint', {
              count: stack.noteIds.length,
            })}`"
            :aria-label="`${stackLabel(stack)} · ${t('note.stackHint', {
              count: stack.noteIds.length,
            })}`"
            @pointerdown="onStackPointerDown(stack, $event)"
            @click="onStackClick(stack)"
            @dblclick.stop.prevent
            @contextmenu="onStackMenu(stack, $event)"
          >
            <PixelIcon name="note" :size="16" aria-hidden="true" />
            <span class="note-free-stack-text">
              <span class="note-free-stack-name">{{ stackLabel(stack) }}</span>
              <span class="note-free-stack-count">
                {{ t('note.stackCount', { count: stack.noteIds.length }) }}
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="marquee"
      class="note-free-marquee"
      :style="{
        left: `${marquee.left}px`,
        top: `${marquee.top}px`,
        width: `${marquee.width}px`,
        height: `${marquee.height}px`,
      }"
      aria-hidden="true"
    />

    <div v-if="cards.length === 0" class="note-free-empty">
      <button type="button" class="note-free-empty-btn" @click="emit('create')">
        <PixelIcon name="plus" :size="18" aria-hidden="true" />
        {{ t('note.new') }}
      </button>
    </div>

    <div class="note-free-zoom">
      <button
        type="button"
        class="note-free-zoom-btn"
        :aria-label="t('note.autoArrange')"
        :title="t('note.autoArrange')"
        :disabled="cards.length === 0"
        @click="autoArrange"
      >
        <PixelIcon name="sort" :size="14" aria-hidden="true" />
      </button>
      <span class="note-free-zoom-divider" aria-hidden="true" />
      <button
        type="button"
        class="note-free-zoom-btn"
        :aria-label="t('note.zoomOut')"
        :title="t('note.zoomOut')"
        @click="zoomBy(1 / ZOOM_STEP)"
      >
        <PixelIcon name="minus" :size="14" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="note-free-zoom-value"
        :aria-label="t('note.zoomReset')"
        :title="t('note.zoomReset')"
        @click="resetZoom"
      >
        {{ zoomLabel }}
      </button>
      <button
        type="button"
        class="note-free-zoom-btn"
        :aria-label="t('note.zoomIn')"
        :title="t('note.zoomIn')"
        @click="zoomBy(ZOOM_STEP)"
      >
        <PixelIcon name="plus" :size="14" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.note-free {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.note-free-viewport {
  position: absolute;
  inset: 0;
  overflow: auto;
  cursor: default;
  scrollbar-width: none;
  -ms-overflow-style: none;
  overscroll-behavior: contain;
}

.note-free.is-space .note-free-viewport {
  cursor: grab;
}

.note-free.is-selecting .note-free-viewport {
  cursor: crosshair;
}

.note-free.is-panning .note-free-viewport,
.note-free.is-panning .note-free-card {
  cursor: grabbing;
}

.note-free-viewport::-webkit-scrollbar {
  display: none;
}

.note-free-space {
  position: relative;
  overflow: hidden;
}

.note-free-stage {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
}

.note-free-card {
  position: absolute;
  box-sizing: border-box;
  width: max-content;
  min-width: 120px;
  max-width: 300px;
  padding: var(--ld-space-12) var(--ld-space-14) var(--ld-space-24);
  font-size: var(--ld-fs-body-sm);
  text-align: left;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 0;
  box-shadow: 0 2px 8px var(--ld-shadow);
  cursor: grab;
  user-select: none;
  touch-action: none;
  transition: box-shadow var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-free-card:hover {
  box-shadow: 0 7px 18px var(--ld-shadow);
}

.note-free-card.is-active {
  outline: 2px solid var(--ld-ink);
  outline-offset: -2px;
}

/* 框选中的便签用强调色描边；当前编辑项仍由 is-active 的深色描边盖住。 */
.note-free-card.is-selected {
  outline: 2px solid var(--ld-accent);
  outline-offset: 2px;
}

.note-free-card.is-active.is-selected {
  outline-color: var(--ld-ink);
}

/* 折叠进堆里的便签只保留 DOM 供量尺寸，不再参与渲染和框选。 */
.note-free-card.is-stacked {
  visibility: hidden;
  pointer-events: none;
}

/* 框选矩形画在视口坐标系里，缩放画布时不会跟着变粗。 */
.note-free-marquee {
  position: absolute;
  z-index: 100001;
  pointer-events: none;
  background-color: color-mix(in srgb, var(--ld-accent) 12%, transparent);
  border: 1px dashed var(--ld-accent);
}

/* 折叠堆：几张错位叠起来的卡片，点击展开回原来的画布位置。 */
.note-free-stack {
  position: absolute;
  display: inline-flex;
  align-items: center;
  gap: var(--ld-space-8);
  min-height: 44px;
  max-width: 220px;
  padding: var(--ld-space-10) var(--ld-space-14);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  box-shadow:
    5px 5px 0 -1px var(--ld-surface),
    5px 5px 0 0 var(--ld-line),
    10px 10px 0 -1px var(--ld-surface),
    10px 10px 0 0 var(--ld-line),
    0 10px 24px var(--ld-shadow);
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.note-free-stack:hover {
  border-color: var(--ld-accent);
}

.note-free-stack:active {
  cursor: grabbing;
}

.note-free-stack-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  text-align: left;
}

.note-free-stack-name {
  overflow: hidden;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-free-stack-count {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.note-free-stack:focus-visible {
  outline: 2px solid var(--ld-accent);
  outline-offset: 2px;
}

.note-free-card.is-dragging {
  cursor: grabbing;
  box-shadow: var(--ld-drag-shadow);
  transition: none;
}

.note-free-card.is-resizing {
  cursor: ew-resize;
  box-shadow: 0 7px 18px var(--ld-shadow);
  transition: none;
}

/* 左右边框的拖宽热区：平时隐形，悬停/拖动时露出一道细握把 */
.note-free-grip {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 10px;
  cursor: ew-resize;
  touch-action: none;
  z-index: 1;
}

.note-free-grip.is-left {
  left: -3px;
}

.note-free-grip.is-right {
  right: -3px;
}

.note-free-grip::after {
  position: absolute;
  top: 50%;
  width: 2px;
  height: 32px;
  content: '';
  background-color: currentColor;
  border-radius: 1px;
  opacity: 0;
  transform: translateY(-50%);
  transition: opacity var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-free-grip.is-left::after {
  left: 4px;
}

.note-free-grip.is-right::after {
  right: 4px;
}

.note-free-card:hover .note-free-grip::after,
.note-free-card.is-resizing .note-free-grip::after {
  opacity: 0.32;
}

.note-free-card:focus-visible {
  outline: 2px solid var(--ld-ink);
  outline-offset: 2px;
}

.note-free-body {
  line-height: 1.6;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  /* 与 NoteCanvas 一致：粗体用真字重，斜体靠合成。 */
  font-synthesis: style;
}

.note-free-body.is-empty::before {
  content: attr(data-empty);
  opacity: 0.5;
  pointer-events: none;
}

.note-free-body :deep(img) {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 4px 0;
  border-radius: var(--ld-radius);
  /* 预览里的图片不参与原生拖拽，否则按住图片拖不动便签。 */
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
}

.note-free-body :deep(div),
.note-free-body :deep(p) {
  min-height: 1em;
}

.note-free-body :deep(font[size='2']) {
  font-size: var(--ld-fs-rich-sm);
}

.note-free-body :deep(font[size='3']) {
  font-size: var(--ld-fs-rich-md);
}

.note-free-body :deep(font[size='5']) {
  font-size: var(--ld-fs-rich-lg);
}

.note-free-time {
  position: absolute;
  right: var(--ld-space-10);
  bottom: var(--ld-space-4);
  font-size: var(--ld-fs-micro);
  line-height: 1.4;
  opacity: 0.55;
  font-variant-numeric: tabular-nums;
}

.note-free-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.note-free-empty-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--ld-space-8);
  padding: var(--ld-space-10) var(--ld-space-20);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text-soft);
  pointer-events: auto;
  background-color: color-mix(in srgb, var(--ld-surface) 72%, transparent);
  border: 1px dashed var(--ld-line);
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.note-free-empty-btn:hover {
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.note-free-empty-btn:focus-visible {
  outline: 2px solid var(--ld-accent);
  outline-offset: 2px;
}

.note-free-zoom {
  position: absolute;
  right: var(--ld-space-14);
  bottom: var(--ld-space-14);
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  box-shadow: 0 4px 12px var(--ld-shadow);
}

.note-free-zoom-btn,
.note-free-zoom-value {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0;
  font: inherit;
  color: var(--ld-text-soft);
  background: transparent;
  border: 0;
  border-radius: calc(var(--ld-radius) / 2);
  cursor: pointer;
}

.note-free-zoom-btn {
  width: 24px;
}

.note-free-zoom-divider {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background-color: var(--ld-line);
}

.note-free-zoom-btn:disabled {
  cursor: default;
  opacity: 0.4;
}

.note-free-zoom-btn:disabled:hover {
  color: var(--ld-text-soft);
  background-color: transparent;
}

.note-free-zoom-value {
  min-width: 46px;
  padding: 0 var(--ld-space-4);
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
}

.note-free-zoom-btn:hover,
.note-free-zoom-value:hover {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
}

.note-free-zoom-btn:focus-visible,
.note-free-zoom-value:focus-visible {
  outline: 2px solid var(--ld-accent);
  outline-offset: 1px;
}

@media (prefers-reduced-motion: reduce) {
  .note-free-card {
    transition: none;
  }
}
</style>
