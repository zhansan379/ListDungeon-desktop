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
}>();

const emit = defineEmits<{
  select: [noteId: string | null];
  edit: [noteId: string];
  menu: [note: NoteRow, event: MouseEvent];
  place: [items: Array<{ id: string; x: number; y: number }>];
  resize: [items: Array<{ id: string; x: number; y: number; width: number }>];
  create: [];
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
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 1.15;
const WHEEL_ZOOM = 0.0015;
const DRAG_SLOP = 4;
const CLICK_GUARD = 280;

const viewportEl = ref<HTMLElement | null>(null);
const stageEl = ref<HTMLElement | null>(null);
const zoom = ref(1);
const panning = ref(false);
const draggingId = ref<string | null>(null);
const resizingId = ref<string | null>(null);
const viewportSize = reactive({ w: 0, h: 0 });
const cardSizes = reactive<Record<string, { w: number; h: number }>>({});
const dragPositions = reactive<Record<string, { x: number; y: number }>>({});
const resizePreviews = reactive<
  Record<string, { x: number; y: number; width: number }>
>({});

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

let drag: CardDrag | null = null;
let resizing: CardResize | null = null;
let pan: PanState | null = null;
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

function onBackgroundPointerDown(event: PointerEvent): void {
  if (event.button !== 0 && event.button !== 1) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest('[data-free-note-id], .note-free-zoom, .note-free-empty')
  ) {
    return;
  }
  const viewport = viewportEl.value;
  if (!viewport) return;
  event.preventDefault();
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

function onCardPointerDown(
  card: FreeCanvasCard,
  index: number,
  event: PointerEvent,
): void {
  if (event.button !== 0) return;
  event.stopPropagation();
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

defineExpose({ suggestPosition });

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
});
</script>

<template>
  <div class="note-free" :class="{ 'is-panning': panning }">
    <div
      ref="viewportEl"
      class="note-free-viewport"
      @wheel.prevent="onWheel"
      @pointerdown="onBackgroundPointerDown"
    >
      <div class="note-free-space" :style="spaceStyle">
        <div ref="stageEl" class="note-free-stage" :style="stageStyle">
          <div
            v-for="(card, index) in cards"
            :key="card.note.id"
            class="note-free-card"
            :class="{
              'is-active': card.note.id === activeNoteId,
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
        </div>
      </div>
    </div>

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
  cursor: grab;
  scrollbar-width: none;
  -ms-overflow-style: none;
  overscroll-behavior: contain;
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
