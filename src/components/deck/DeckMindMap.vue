<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import type { CardWithState } from '@/data/services/deckService';
import type { DeckRow } from '@/data/rows';
import { storage } from '@/platform/storage';
import {
  plainFlashcardText,
  splitAnswerLineText,
} from '@/utils/flashcardMarkdown';

const props = defineProps<{
  deck: DeckRow | null;
  items: CardWithState[];
  chapters: DeckRow[];
  selectedCardId: string;
}>();

const emit = defineEmits<{
  select: [item: CardWithState];
  edit: [item: CardWithState];
}>();

const { t } = useI18n();
const { labels } = useUiMode();

/* ---------------- 数据：卡组 → 章节 → 卡片 ---------------- */

const UNGROUPED_KEY = '__ungrouped';

interface MindmapGroup {
  key: string;
  name: string;
  cards: CardWithState[];
}

/** 思维导图只取题面纯文本；完整内容留给右侧详情。 */
function cardTitle(item: CardWithState): string {
  const split = splitAnswerLineText(item.card.front);
  const text = plainFlashcardText(split ? split.question : item.card.front);
  return text.replace(/\s+/g, ' ').trim() || t('deck.study.imageCard');
}

const groups = computed<MindmapGroup[]>(() => {
  const knownChapterIds = new Set(props.chapters.map((chapter) => chapter.id));
  const buckets = new Map<string, CardWithState[]>();

  for (const item of props.items) {
    const chapterId = item.card.chapter_id ?? '';
    const key =
      chapterId && knownChapterIds.has(chapterId) ? chapterId : UNGROUPED_KEY;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }

  const list = props.chapters.map((chapter) => ({
    key: chapter.id,
    name: chapter.name,
    cards: buckets.get(chapter.id) ?? [],
  }));
  const ungrouped = buckets.get(UNGROUPED_KEY) ?? [];
  if (ungrouped.length > 0 || list.length === 0) {
    list.push({
      key: UNGROUPED_KEY,
      name: t('deck.ungroupedChapter'),
      cards: ungrouped,
    });
  }
  return list;
});

const mindmapGroups = computed(() =>
  groups.value.filter((group) => group.cards.length > 0),
);
const hasChapters = computed(
  () => props.chapters.length > 0 && mindmapGroups.value.length > 0,
);

const expandedKeys = ref<Set<string>>(new Set());
const allExpanded = computed(() => {
  const list = mindmapGroups.value;
  if (list.length === 0) return false;
  return list.every((group) => expandedKeys.value.has(group.key));
});

watch(
  [() => props.deck?.id, () => props.chapters],
  () => {
    expandedKeys.value = new Set(mindmapGroups.value.map((group) => group.key));
  },
  { immediate: true },
);

function setAllExpanded(expanded: boolean): void {
  expandedKeys.value = expanded
    ? new Set(mindmapGroups.value.map((group) => group.key))
    : new Set();
}

function toggleChapter(key: string): void {
  const next = new Set(expandedKeys.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedKeys.value = next;
}

/* ---------------- 布局：双侧思维导图，手动计算坐标 ---------------- */

type MindNodeSide = 'root' | 'left' | 'right';
type MindNodeKind = 'deck' | 'chapter' | 'card';

interface MindmapNode {
  key: string;
  kind: MindNodeKind;
  name: string;
  side: MindNodeSide;
  x: number;
  y: number;
  cardId?: string;
  chapterKey?: string;
  selected?: boolean;
}

interface MindmapEdge {
  key: string;
  tone: 'trunk' | 'leaf';
  d: string;
}

interface MindmapLayout {
  nodes: MindmapNode[];
  edges: MindmapEdge[];
  width: number;
  height: number;
  originX: number;
  originY: number;
}

/** 行高与各列间距：留足留白，画布比视口大，靠拖动查看。 */
const MM_PAD = 96;
const MM_ROW = 30;
const MM_CHAPTER_GAP = 34;
const MM_ROOT_HALF = 115;
const MM_CHAPTER_DOT = 214;
const MM_CHAPTER_WIDTH = 176;
const MM_LABEL_GAP = 12;
const MM_CARD_DOT = 454;
const MM_CARD_WIDTH = 320;

type MindmapDirection = 'both' | 'right' | 'left';

const DIRECTION_KEY = 'listdungeon.deckMindmapDirection';

function readDirection(): MindmapDirection {
  const raw = storage.get(DIRECTION_KEY);
  return raw === 'right' || raw === 'left' ? raw : 'both';
}

const direction = ref<MindmapDirection>(readDirection());
const directionLabel = computed(() => {
  if (direction.value === 'right') return t('deck.mindmap.right');
  if (direction.value === 'left') return t('deck.mindmap.left');
  return t('deck.mindmap.both');
});

function cycleDirection(): void {
  const next: MindmapDirection =
    direction.value === 'both'
      ? 'right'
      : direction.value === 'right'
        ? 'left'
        : 'both';
  direction.value = next;
  storage.set(DIRECTION_KEY, next);
  void nextTick(centerView);
}

function groupsForSide(side: 'left' | 'right'): MindmapGroup[] {
  const list = mindmapGroups.value;
  if (direction.value !== 'both') {
    return direction.value === side ? list : [];
  }
  return list.filter((_, index) =>
    side === 'right' ? index % 2 === 0 : index % 2 === 1,
  );
}

function branchPath(x1: number, y1: number, x2: number, y2: number): string {
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}

function buildLayout(): MindmapLayout {
  const nodes: MindmapNode[] = [];
  const rawEdges: Array<{
    key: string;
    tone: 'trunk' | 'leaf';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }> = [];

  nodes.push({
    key: 'root',
    kind: 'deck',
    name: props.deck?.name || labels.value.unnamedDeck,
    side: 'root',
    x: 0,
    y: 0,
  });

  function cardNode(
    item: CardWithState,
    side: 'left' | 'right',
    x: number,
    y: number,
  ): MindmapNode {
    return {
      key: `card:${item.card.id}`,
      kind: 'card',
      name: cardTitle(item),
      side,
      x,
      y,
      cardId: item.card.id,
      selected: item.card.id === props.selectedCardId,
    };
  }

  if (props.chapters.length === 0) {
    const list = props.items;
    const dir = direction.value === 'left' ? -1 : 1;
    const side = dir === 1 ? 'right' : 'left';
    const total = Math.max(1, list.length) * MM_ROW;
    const startY = -total / 2 + MM_ROW / 2;
    list.forEach((item, index) => {
      const y = startY + index * MM_ROW;
      const node = cardNode(item, side, dir * MM_CHAPTER_DOT, y);
      nodes.push(node);
      rawEdges.push({
        key: `root-${node.key}`,
        tone: 'trunk',
        x1: dir * MM_ROOT_HALF,
        y1: 0,
        x2: dir * MM_CHAPTER_DOT,
        y2: y,
      });
    });
  } else {
    const sides: Array<{
      side: 'left' | 'right';
      dir: 1 | -1;
      groups: MindmapGroup[];
    }> = [
      {
        side: 'right',
        dir: 1,
        groups: groupsForSide('right'),
      },
      {
        side: 'left',
        dir: -1,
        groups: groupsForSide('left'),
      },
    ];

    for (const sideDef of sides) {
      const { dir, side } = sideDef;
      if (sideDef.groups.length === 0) continue;

      const blocks = sideDef.groups.map((group) => ({
        group,
        cards: expandedKeys.value.has(group.key) ? group.cards : [],
      }));
      const total =
        blocks.reduce(
          (sum, block) => sum + Math.max(1, block.cards.length) * MM_ROW,
          0,
        ) +
        Math.max(0, blocks.length - 1) * MM_CHAPTER_GAP;

      let cursor = -total / 2;
      for (const block of blocks) {
        const bodyHeight = Math.max(1, block.cards.length) * MM_ROW;
        const chapterY = cursor + bodyHeight / 2;

        nodes.push({
          key: `chapter:${block.group.key}`,
          kind: 'chapter',
          name: block.group.name,
          side,
          x: dir * MM_CHAPTER_DOT,
          y: chapterY,
          chapterKey: block.group.key,
        });
        rawEdges.push({
          key: `trunk:${block.group.key}`,
          tone: 'trunk',
          x1: dir * MM_ROOT_HALF,
          y1: 0,
          x2: dir * MM_CHAPTER_DOT,
          y2: chapterY,
        });

        if (block.cards.length > 0) {
          const firstY =
            cursor +
            (bodyHeight - block.cards.length * MM_ROW) / 2 +
            MM_ROW / 2;
          block.cards.forEach((item, index) => {
            const y = firstY + index * MM_ROW;
            const node = cardNode(item, side, dir * MM_CARD_DOT, y);
            nodes.push(node);
            rawEdges.push({
              key: `leaf:${block.group.key}:${item.card.id}`,
              tone: 'leaf',
              x1: dir * (MM_CHAPTER_DOT + MM_LABEL_GAP + MM_CHAPTER_WIDTH),
              y1: chapterY,
              x2: dir * MM_CARD_DOT,
              y2: y,
            });
          });
        }

        cursor += bodyHeight + MM_CHAPTER_GAP;
      }
    }
  }

  let minX = -MM_ROOT_HALF;
  let maxX = MM_ROOT_HALF;
  let minY = -24;
  let maxY = 24;

  for (const node of nodes) {
    if (node.side === 'root') continue;
    const labelEdge =
      node.kind === 'chapter'
        ? MM_LABEL_GAP + MM_CHAPTER_WIDTH
        : MM_LABEL_GAP + MM_CARD_WIDTH;
    const dotHalf = node.kind === 'chapter' ? 7 : 5;
    if (node.side === 'right') {
      maxX = Math.max(maxX, node.x + labelEdge);
      minX = Math.min(minX, node.x - dotHalf);
    } else {
      minX = Math.min(minX, node.x - labelEdge);
      maxX = Math.max(maxX, node.x + dotHalf);
    }
    minY = Math.min(minY, node.y - 16);
    maxY = Math.max(maxY, node.y + 16);
  }

  const originX = MM_PAD - minX;
  const originY = MM_PAD - minY;

  return {
    nodes,
    edges: rawEdges.map((edge) => ({
      key: edge.key,
      tone: edge.tone,
      d: branchPath(
        edge.x1 + originX,
        edge.y1 + originY,
        edge.x2 + originX,
        edge.y2 + originY,
      ),
    })),
    width: maxX - minX + MM_PAD * 2,
    height: maxY - minY + MM_PAD * 2,
    originX,
    originY,
  };
}

/* ---------------- 视图：拖动平移 + 缩放 ---------------- */

const viewportRef = ref<HTMLElement | null>(null);
const zoom = ref(1);
const view = ref({ x: 0, y: 0 });
const panning = ref(false);
const layout = computed(buildLayout);
const zoomPercent = computed(() => `${Math.round(zoom.value * 100)}%`);

const planeStyle = computed(() => ({
  width: `${layout.value.width}px`,
  height: `${layout.value.height}px`,
  transform: `translate(${view.value.x - layout.value.originX * zoom.value}px, ${
    view.value.y - layout.value.originY * zoom.value
  }px) scale(${zoom.value})`,
}));

function nodeStyle(node: MindmapNode): Record<string, string> {
  return {
    left: `${node.x + layout.value.originX}px`,
    top: `${node.y + layout.value.originY}px`,
  };
}

function clampView(
  point: { x: number; y: number },
  nextZoom = zoom.value,
): { x: number; y: number } {
  const viewport = viewportRef.value;
  if (!viewport) return point;
  const margin = 120;
  const left = point.x - layout.value.originX * nextZoom;
  const top = point.y - layout.value.originY * nextZoom;
  const right = left + layout.value.width * nextZoom;
  const bottom = top + layout.value.height * nextZoom;

  let { x, y } = point;
  if (right < margin) x += margin - right;
  else if (left > viewport.clientWidth - margin) {
    x -= left - (viewport.clientWidth - margin);
  }
  if (bottom < margin) y += margin - bottom;
  else if (top > viewport.clientHeight - margin) {
    y -= top - (viewport.clientHeight - margin);
  }
  return { x, y };
}

/** 以整张图的中心对齐视口，单侧模式会自动把根节点推到偏一侧。 */
function centerView(): void {
  const viewport = viewportRef.value;
  if (!viewport) return;
  view.value = {
    x:
      viewport.clientWidth / 2 -
      (layout.value.width / 2 - layout.value.originX) * zoom.value,
    y:
      viewport.clientHeight / 2 -
      (layout.value.height / 2 - layout.value.originY) * zoom.value,
  };
}

function zoomAt(next: number, px?: number, py?: number): void {
  const viewport = viewportRef.value;
  if (!viewport) return;
  const clamped = Math.min(2.5, Math.max(0.4, next));
  if (Math.abs(clamped - zoom.value) < 0.001) return;
  const cx = px ?? viewport.clientWidth / 2;
  const cy = py ?? viewport.clientHeight / 2;
  const relX = (cx - view.value.x) / zoom.value;
  const relY = (cy - view.value.y) / zoom.value;
  zoom.value = clamped;
  view.value = clampView(
    { x: cx - relX * clamped, y: cy - relY * clamped },
    clamped,
  );
}

function zoomBy(direction: -1 | 1): void {
  zoomAt(zoom.value * (direction > 0 ? 1.2 : 1 / 1.2));
}

function onWheel(event: WheelEvent): void {
  event.preventDefault();
  const rect = viewportRef.value?.getBoundingClientRect();
  if (!rect) return;
  const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
  zoomAt(
    zoom.value * factor,
    event.clientX - rect.left,
    event.clientY - rect.top,
  );
}

let dragStart: {
  px: number;
  py: number;
  x: number;
  y: number;
} | null = null;
let dragMoved = false;
let suppressClick = false;

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  dragStart = {
    px: event.clientX,
    py: event.clientY,
    x: view.value.x,
    y: view.value.y,
  };
  dragMoved = false;
}

function onPointerMove(event: PointerEvent): void {
  if (!dragStart) return;
  const dx = event.clientX - dragStart.px;
  const dy = event.clientY - dragStart.py;
  if (!dragMoved && Math.hypot(dx, dy) > 4) {
    dragMoved = true;
    panning.value = true;
  }
  if (!dragMoved) return;
  view.value = clampView({
    x: dragStart.x + dx,
    y: dragStart.y + dy,
  });
}

function onPointerUp(): void {
  if (!dragStart) return;
  if (dragMoved) {
    suppressClick = true;
    window.setTimeout(() => {
      suppressClick = false;
    }, 0);
  }
  dragStart = null;
  dragMoved = false;
  panning.value = false;
}

function onDoubleClick(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return;
  zoom.value = 1;
  centerView();
}

function onNodeClick(node: MindmapNode): void {
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  if (node.kind === 'deck') {
    setAllExpanded(!allExpanded.value);
    return;
  }
  if (node.kind === 'chapter' && node.chapterKey) {
    toggleChapter(node.chapterKey);
    return;
  }
  if (node.kind === 'card' && node.cardId) {
    const item = props.items.find((entry) => entry.card.id === node.cardId);
    if (item) emit('select', item);
  }
}

function onNodeDoubleClick(node: MindmapNode): void {
  if (node.kind !== 'card' || !node.cardId) return;
  const item = props.items.find((entry) => entry.card.id === node.cardId);
  if (item) emit('edit', item);
}

let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', onPointerUp);
  resizeObserver = new ResizeObserver(() => {
    view.value = clampView(view.value);
  });
  if (viewportRef.value) resizeObserver.observe(viewportRef.value);
  void nextTick(centerView);
});

onUnmounted(() => {
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <div class="mindmap">
    <div class="mindmap-tools">
      <button
        type="button"
        class="mindmap-tool"
        :aria-label="t('deck.mindmap.zoomOut')"
        :title="t('deck.mindmap.zoomOut')"
        @click="zoomBy(-1)"
      >
        <PixelIcon name="minus" :size="14" aria-hidden="true" />
      </button>
      <span class="mindmap-zoom">{{ zoomPercent }}</span>
      <button
        type="button"
        class="mindmap-tool"
        :aria-label="t('deck.mindmap.zoomIn')"
        :title="t('deck.mindmap.zoomIn')"
        @click="zoomBy(1)"
      >
        <PixelIcon name="plus" :size="14" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="mindmap-tool mindmap-direction"
        :aria-label="t('deck.mindmap.directionToggle')"
        :title="t('deck.mindmap.directionTitle', { label: directionLabel })"
        @click="cycleDirection"
      >
        {{ directionLabel }}
      </button>
      <button
        v-if="hasChapters"
        type="button"
        class="mindmap-tool mindmap-expand"
        :aria-expanded="allExpanded"
        :title="
          allExpanded
            ? t('deck.mindmap.collapseAll')
            : t('deck.mindmap.expandAll')
        "
        @click="setAllExpanded(!allExpanded)"
      >
        <PixelIcon
          :name="allExpanded ? 'chevron-right' : 'chevron-down'"
          :size="14"
          aria-hidden="true"
        />
        {{
          allExpanded ? t('deck.mindmap.collapse') : t('deck.mindmap.expand')
        }}
      </button>
    </div>

    <div v-if="items.length === 0" class="mindmap-empty">
      {{ labels.emptyDeck }}
    </div>

    <div
      v-else
      ref="viewportRef"
      class="mindmap-viewport"
      :class="{ 'is-panning': panning }"
      @wheel="onWheel"
      @pointerdown="onPointerDown"
      @dblclick="onDoubleClick"
    >
      <div class="mindmap-plane" :style="planeStyle">
        <svg
          class="mindmap-links"
          :width="layout.width"
          :height="layout.height"
          :viewBox="`0 0 ${layout.width} ${layout.height}`"
          aria-hidden="true"
        >
          <path
            v-for="edge in layout.edges"
            :key="edge.key"
            :d="edge.d"
            :class="`is-${edge.tone}`"
          />
        </svg>

        <button
          v-for="node in layout.nodes"
          :key="node.key"
          type="button"
          class="mindmap-node"
          :class="[
            `is-${node.side}`,
            `is-${node.kind}`,
            { 'is-selected': node.selected },
          ]"
          :style="nodeStyle(node)"
          :title="node.name"
          @click="onNodeClick(node)"
          @dblclick.stop="onNodeDoubleClick(node)"
        >
          <span class="mindmap-dot" aria-hidden="true" />
          <span class="mindmap-label">{{ node.name }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mindmap {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
}

.mindmap-tools {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  padding: 0 var(--ld-space-14) 6px;
}

.mindmap-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 26px;
  height: 26px;
  padding: 0 6px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.mindmap-tool:hover {
  color: var(--ld-ink);
  border-color: var(--ld-accent);
}

.mindmap-tool :deep(.pxi) {
  background-color: currentColor;
}

.mindmap-direction,
.mindmap-expand {
  margin-left: var(--ld-space-8);
  color: var(--ld-accent-deep);
}

.mindmap-zoom {
  min-width: 42px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--ld-muted);
}

.mindmap-viewport {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.mindmap-viewport.is-panning {
  cursor: grabbing;
}

.mindmap-plane {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.mindmap-links {
  position: absolute;
  top: 0;
  left: 0;
  overflow: visible;
  pointer-events: none;
}

.mindmap-links path {
  fill: none;
  stroke: var(--ld-accent-strong);
  stroke-width: 1.4;
  opacity: 0.55;
}

.mindmap-links path.is-leaf {
  stroke: var(--ld-line);
  opacity: 0.9;
}

.mindmap-node {
  position: absolute;
  display: inline-flex;
  align-items: center;
  gap: var(--ld-space-8);
  padding: 0;
  background: none;
  border: 0;
  font: inherit;
  color: var(--ld-text-soft);
  white-space: nowrap;
  cursor: pointer;
  transform: translate(0, -50%);
}

.mindmap-node.is-left {
  flex-direction: row-reverse;
  transform: translate(-100%, -50%);
}

.mindmap-dot {
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background-color: var(--ld-muted);
}

.mindmap-label {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mindmap-node.is-root {
  justify-content: center;
  gap: 0;
  padding: 7px var(--ld-space-16);
  background-color: var(--ld-accent);
  border: 1px solid var(--ld-accent-deep);
  color: var(--ld-surface);
  transform: translate(-50%, -50%);
}

.mindmap-node.is-root .mindmap-dot {
  display: none;
}

.mindmap-node.is-root .mindmap-label {
  max-width: 200px;
  font-size: var(--ld-fs-section);
  font-weight: 700;
}

.mindmap-node.is-chapter .mindmap-dot {
  width: 7px;
  height: 7px;
  background-color: var(--ld-accent);
}

.mindmap-node.is-chapter .mindmap-label {
  max-width: 176px;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  color: var(--ld-ink);
}

.mindmap-node.is-chapter:hover .mindmap-label {
  color: var(--ld-accent-deep);
}

.mindmap-node.is-card .mindmap-label {
  max-width: 320px;
  font-size: var(--ld-fs-caption);
}

.mindmap-node.is-card:hover .mindmap-label {
  color: var(--ld-ink);
}

.mindmap-node.is-card.is-selected .mindmap-dot {
  background-color: var(--ld-accent-strong);
}

.mindmap-node.is-card.is-selected .mindmap-label {
  font-weight: 700;
  color: var(--ld-accent-deep);
}

.mindmap-empty {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 220px;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-muted);
}
</style>
