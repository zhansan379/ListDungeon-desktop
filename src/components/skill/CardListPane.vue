<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { init, use } from 'echarts/core';
import { TreeChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { ECharts, EChartsCoreOption, ECElementEvent } from 'echarts/core';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import LdToast from '@/components/LdToast.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import { useSegmentedThumb } from '@/composables/useSegmentedThumb';
import { useToast } from '@/composables/useToast';
import { useSkillStore } from '@/stores/skill';
import { useThemeStore } from '@/stores/theme';
import type { CardWithState, StudyQuota } from '@/data/services/skillService';
import { getStudyQuota } from '@/data/services/skillService';
import type { DeckRow } from '@/data/rows';
import { DAY_MS, localDate } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import { getDatabase } from '@/platform/db';
import { dueLabelOf } from '@/utils/cardFormat';
import {
  plainFlashcardText,
  splitAnswerLineText,
} from '@/utils/flashcardMarkdown';

use([TreeChart, TooltipComponent, CanvasRenderer]);

type CardViewMode = 'list' | 'mindmap';
type PoolFilter = 'all' | 'in' | 'out';

type MindNodeKind = 'deck' | 'chapter' | 'card';

interface MindNode {
  name: string;
  kind: MindNodeKind;
  cardId?: string;
  chapterKey?: string;
  children?: MindNode[];
  symbolSize?: number;
  itemStyle?: { color: string };
  label?: Record<string, string | number>;
}

const props = defineProps<{
  deck: DeckRow | null;
  items: CardWithState[];
  chapters: DeckRow[];
  selectedCardId: string;
  query: string;
  viewMode: CardViewMode;
  chapterJump: { chapterId: string; nonce: number } | null;
}>();

const emit = defineEmits<{
  'update:query': [value: string];
  'update:viewMode': [value: CardViewMode];
  select: [item: CardWithState];
  create: [];
  createChapter: [];
  chapterMenu: [chapterId: string, event: MouseEvent];
}>();

const skill = useSkillStore();
const theme = useThemeStore();

const viewSegRef = ref<HTMLElement | null>(null);
useSegmentedThumb(viewSegRef);

/** 列表和思维导图只取题面纯文本；完整内容留给右侧详情。 */
function cardFront(item: CardWithState): string {
  const split = splitAnswerLineText(item.card.front);
  return plainFlashcardText(split ? split.question : item.card.front);
}

const UNGROUPED_KEY = '__ungrouped';

interface ChapterGroup {
  key: string;
  chapter: DeckRow | null;
  name: string;
  count: number;
  cards: Array<{ item: CardWithState; front: string }>;
}

const { toast, showToast } = useToast();
const poolFilter = ref<PoolFilter>('all');
const poolSelectedIds = ref<string[]>([]);
const poolAutoIds = ref<string[]>([]);
const poolBusy = ref(false);
const poolNow = ref(Date.now());
const quota = ref<StudyQuota>({ limit: 10, used: 0, addedToday: 0 });

const hasActiveFilter = computed(
  () => props.query.trim() !== '' || poolFilter.value !== 'all',
);

const listSourceItems = computed(() => {
  if (poolFilter.value === 'all') return props.items;
  const inPool = poolFilter.value === 'in';
  return props.items.filter(
    (item) => (item.state.in_study_pool === 1) === inPool,
  );
});
const addableItems = computed(() =>
  props.items.filter((item) => item.state.in_study_pool !== 1),
);
const inPoolCount = computed(
  () => props.items.filter((item) => item.state.in_study_pool === 1).length,
);
const unselectedCount = computed(() => props.items.length - inPoolCount.value);
const selectableItems = computed(() =>
  poolFilter.value === 'in'
    ? props.items.filter((item) => item.state.in_study_pool === 1)
    : addableItems.value,
);
const selectedPoolSet = computed(() => new Set(poolSelectedIds.value));
const selectedPoolCount = computed(() => poolSelectedIds.value.length);
const allPoolSelected = computed(
  () =>
    selectableItems.value.length > 0 &&
    selectableItems.value.every((item) =>
      selectedPoolSet.value.has(item.card.id),
    ),
);
const remainingQuota = computed(() =>
  Math.max(0, quota.value.limit - quota.value.used),
);
const addedToday = computed(() => quota.value.addedToday);
const addedRoom = computed(() =>
  Math.max(0, quota.value.limit - addedToday.value),
);
const poolWarning = computed(() => {
  if (poolFilter.value === 'in' || selectedPoolCount.value === 0) return '';
  const totalAfterAdd = addedToday.value + selectedPoolCount.value;
  if (totalAfterAdd > quota.value.limit) {
    return `今天已加入 ${addedToday.value} 张，本次选择后共 ${totalAfterAdd} 张，超过每日新学额度 ${quota.value.limit} 张；多出的会排队，明天继续。`;
  }
  if (selectedPoolCount.value > remainingQuota.value) {
    return `今日还能学 ${remainingQuota.value} 张新卡，本次选了 ${selectedPoolCount.value} 张；多出的会排队。`;
  }
  return '';
});

function setPoolFilter(next: PoolFilter): void {
  if (poolFilter.value === next) return;
  poolFilter.value = next;
  poolSelectedIds.value = [];
  poolAutoIds.value = [];
}

function isPoolSelectable(item: CardWithState): boolean {
  return poolFilter.value === 'in'
    ? item.state.in_study_pool === 1
    : item.state.in_study_pool !== 1;
}

function togglePoolCard(cardId: string): void {
  if (suppressClick()) return;
  if (selectedPoolSet.value.has(cardId)) {
    poolSelectedIds.value = poolSelectedIds.value.filter((id) => id !== cardId);
    poolAutoIds.value = poolAutoIds.value.filter((id) => id !== cardId);
    return;
  }
  poolSelectedIds.value = [...poolSelectedIds.value, cardId];
}

function toggleAllPool(): void {
  const ids = selectableItems.value.map((item) => item.card.id);
  if (allPoolSelected.value) {
    poolSelectedIds.value = poolSelectedIds.value.filter(
      (id) => !ids.includes(id),
    );
    poolAutoIds.value = poolAutoIds.value.filter((id) => !ids.includes(id));
    return;
  }
  const chosen = new Set(poolSelectedIds.value);
  poolSelectedIds.value = [
    ...poolSelectedIds.value,
    ...ids.filter((id) => !chosen.has(id)),
  ];
}

function groupSelectableItems(group: ChapterGroup): CardWithState[] {
  return group.cards
    .map((entry) => entry.item)
    .filter((item) => isPoolSelectable(item));
}

function groupSelectableCount(group: ChapterGroup): number {
  return groupSelectableItems(group).length;
}

function groupAllSelected(group: ChapterGroup): boolean {
  const items = groupSelectableItems(group);
  return (
    items.length > 0 &&
    items.every((item) => selectedPoolSet.value.has(item.card.id))
  );
}

function groupSomeSelected(group: ChapterGroup): boolean {
  const items = groupSelectableItems(group);
  const count = items.filter((item) =>
    selectedPoolSet.value.has(item.card.id),
  ).length;
  return count > 0 && count < items.length;
}

function toggleGroupPool(group: ChapterGroup): void {
  const ids = groupSelectableItems(group).map((item) => item.card.id);
  if (groupAllSelected(group)) {
    poolSelectedIds.value = poolSelectedIds.value.filter(
      (id) => !ids.includes(id),
    );
    poolAutoIds.value = poolAutoIds.value.filter((id) => !ids.includes(id));
    return;
  }
  const chosen = new Set(poolSelectedIds.value);
  poolSelectedIds.value = [
    ...poolSelectedIds.value,
    ...ids.filter((id) => !chosen.has(id)),
  ];
}

async function loadPoolQuota(): Promise<void> {
  poolNow.value = Date.now();
  try {
    const db = await getDatabase();
    quota.value = await getStudyQuota(
      db,
      localDate(poolNow.value, getTimeZone()),
    );
  } catch {
    // 额度读不到时按默认上限展示，不阻塞手动选卡。
  }
}

async function fillPool(mode: 'order' | 'random'): Promise<void> {
  await loadPoolQuota();
  if (poolFilter.value === 'in') return;

  const manual = new Set(
    poolSelectedIds.value.filter((id) => !poolAutoIds.value.includes(id)),
  );
  const pool = chapterGroups.value
    .flatMap((group) => group.cards.map((entry) => entry.item))
    .filter(
      (item) => item.state.in_study_pool !== 1 && !manual.has(item.card.id),
    );
  if (pool.length === 0) {
    showToast('没有可补位的未加入卡片');
    return;
  }

  const room = Math.max(
    Math.min(remainingQuota.value, addedRoom.value) - manual.size,
    0,
  );
  if (room === 0) {
    if (addedRoom.value === 0) {
      showToast(
        `今天已加入 ${addedToday.value} 张，达到每日新学额度；仍可手动加入，多出的会排队`,
      );
    } else if (remainingQuota.value === 0) {
      showToast('今日新学额度已用完；仍可手动加入，多出的会排队');
    } else {
      showToast('已选卡片达到今日剩余额度');
    }
    return;
  }

  const desired = Math.min(room, pool.length);
  let picks: string[];
  if (mode === 'random') {
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const left = shuffled[i];
      const right = shuffled[j];
      if (left && right) {
        shuffled[i] = right;
        shuffled[j] = left;
      }
    }
    picks = shuffled.slice(0, desired).map((item) => item.card.id);
  } else {
    picks = pool.slice(0, desired).map((item) => item.card.id);
  }

  poolAutoIds.value = picks;
  poolSelectedIds.value = [...manual, ...picks];
}

async function applyPool(): Promise<void> {
  if (selectedPoolCount.value === 0 || poolBusy.value) return;
  const ids = poolSelectedIds.value.slice();
  const nextInPool = poolFilter.value !== 'in';
  poolBusy.value = true;
  try {
    const ok = await skill.setCardsStudyPool(ids, nextInPool);
    if (!ok) {
      showToast(skill.error || '操作失败');
      return;
    }
    showToast(
      nextInPool
        ? `已加入 ${ids.length} 张，按每天 ${quota.value.limit} 张学`
        : `已移出 ${ids.length} 张`,
    );
    poolSelectedIds.value = [];
    poolAutoIds.value = [];
    await loadPoolQuota();
  } finally {
    poolBusy.value = false;
  }
}

function piePercent(item: CardWithState): number {
  if (item.state.review_count === 0) return 0;
  const dueAt = item.state.due_at;
  if (dueAt === null) return 100;
  const interval = Math.max(1, item.state.last_interval_days) * DAY_MS;
  const remain = dueAt - poolNow.value;
  return Math.max(0, Math.min(100, Math.round((remain / interval) * 100)));
}

function pieClass(item: CardWithState): string {
  if (item.state.review_count === 0) return 'is-new';
  const dueAt = item.state.due_at;
  if (dueAt === null) return 'is-far';
  if (dueAt <= poolNow.value) return 'is-due';
  return piePercent(item) >= 50 ? 'is-far' : 'is-soon';
}

function pieStyle(item: CardWithState): Record<string, string> {
  const kind = pieClass(item);
  if (kind === 'is-due' || kind === 'is-new') return {};
  const percent = piePercent(item);
  const color = kind === 'is-far' ? 'var(--ld-success)' : 'var(--ld-warn)';
  return {
    background: `conic-gradient(${color} 0 ${percent}%, var(--ld-panel) ${percent}% 100%)`,
  };
}

const collapsed = ref<Set<string>>(new Set());

function toggleChapter(key: string): void {
  const next = new Set(collapsed.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  collapsed.value = next;
}

/** 搜索/筛选时强制展开，避免匹配结果藏在折叠面板里。 */
function isCollapsed(key: string): boolean {
  return !hasActiveFilter.value && collapsed.value.has(key);
}

/** 没有章节时不需要「未分章」标题，直接把卡片平铺出来。 */
function isGroupExpanded(group: ChapterGroup): boolean {
  if (!group.chapter && props.chapters.length === 0) return true;
  return !isCollapsed(group.key);
}

function openChapterMenu(chapterId: string, event: MouseEvent): void {
  event.stopPropagation();
  emit('chapterMenu', chapterId, event);
}

const chapterGroups = computed<ChapterGroup[]>(() => {
  const knownChapterIds = new Set(props.chapters.map((chapter) => chapter.id));
  const buckets = new Map<string, CardWithState[]>();

  for (const item of listSourceItems.value) {
    const chapterId = item.card.chapter_id ?? '';
    const key =
      chapterId && knownChapterIds.has(chapterId) ? chapterId : UNGROUPED_KEY;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }

  function toGroup(
    key: string,
    chapter: DeckRow | null,
    name: string,
  ): ChapterGroup {
    const items = buckets.get(key) ?? [];
    return {
      key,
      chapter,
      name,
      count: items.length,
      cards: items.map((item) => ({ item, front: cardFront(item) })),
    };
  }

  const groups = props.chapters.map((chapter) =>
    toGroup(chapter.id, chapter, chapter.name),
  );
  const ungrouped = buckets.get(UNGROUPED_KEY) ?? [];
  if (ungrouped.length > 0 || groups.length === 0) {
    groups.push(toGroup(UNGROUPED_KEY, null, '未分章'));
  }

  return hasActiveFilter.value
    ? groups.filter((group) => group.count > 0)
    : groups;
});

const mindmapScrollRef = ref<HTMLElement | null>(null);
const mindmapRef = ref<HTMLElement | null>(null);
const mindmapZoom = ref(1);
const mindmapBaseWidth = ref(640);
const expandedChapterKeys = ref<Set<string>>(new Set());
let mindmapChart: ECharts | null = null;
let mindmapObserver: ResizeObserver | null = null;
let mindmapClickBound = false;
let mindmapCentered = false;
let mindmapSuppressClick = false;
let mindmapPanStart: {
  x: number;
  y: number;
  left: number;
  top: number;
} | null = null;
let mindmapPanMoved = false;

const mindmapGroups = computed(() =>
  chapterGroups.value.filter((group) => group.cards.length > 0),
);
const hasMindmapChapters = computed(
  () => props.chapters.length > 0 && mindmapGroups.value.length > 0,
);
const allChaptersExpanded = computed(() => {
  const groups = mindmapGroups.value;
  if (groups.length === 0) return false;
  return groups.every((group) => expandedChapterKeys.value.has(group.key));
});
const visibleLeafCount = computed(() => {
  if (props.chapters.length === 0) return Math.max(1, props.items.length);
  const groups = mindmapGroups.value;
  if (groups.length === 0) return 1;
  return groups.reduce(
    (sum, group) =>
      sum +
      (expandedChapterKeys.value.has(group.key)
        ? Math.max(1, group.cards.length)
        : 1),
    0,
  );
});
const mindmapBaseHeight = computed(() =>
  Math.max(280, visibleLeafCount.value * 28 + 72),
);
const mindmapStageWidth = computed(() =>
  Math.round(mindmapBaseWidth.value * mindmapZoom.value),
);
const mindmapStageHeight = computed(() =>
  Math.round(mindmapBaseHeight.value * mindmapZoom.value),
);
const mindmapZoomPercent = computed(
  () => `${Math.round(mindmapZoom.value * 100)}%`,
);

function setAllChaptersExpanded(expanded: boolean): void {
  expandedChapterKeys.value = expanded
    ? new Set(mindmapGroups.value.map((group) => group.key))
    : new Set();
  mindmapCentered = !expanded;
  scheduleMindmapRender();
}

function toggleAllChapters(): void {
  setAllChaptersExpanded(!allChaptersExpanded.value);
}

function toggleChapterExpanded(key: string): void {
  const next = new Set(expandedChapterKeys.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedChapterKeys.value = next;
}

watch(
  [() => props.deck?.id, () => props.chapters],
  () => {
    expandedChapterKeys.value = new Set(
      mindmapGroups.value.map((group) => group.key),
    );
    mindmapCentered = false;
  },
  { immediate: true },
);

function cardTitle(item: CardWithState): string {
  return cardFront(item).replace(/\s+/g, ' ').trim() || '（图片卡）';
}

function cssToken(style: CSSStyleDeclaration, name: string): string {
  return style.getPropertyValue(name).trim();
}

function fontSizeToken(style: CSSStyleDeclaration, name: string): number {
  const value = Number.parseFloat(cssToken(style, name));
  return Number.isFinite(value) ? value : 12;
}

function buildMindmapData(style: CSSStyleDeclaration): MindNode | null {
  if (!props.deck) return null;

  const ink = cssToken(style, '--ld-ink');
  const textSoft = cssToken(style, '--ld-text-soft');
  const muted = cssToken(style, '--ld-muted');
  const accent = cssToken(style, '--ld-accent');
  const accentStrong = cssToken(style, '--ld-accent-strong');
  const fontFamily = style.fontFamily;
  const fsDeck = fontSizeToken(style, '--ld-fs-section');
  const fsChapter = fontSizeToken(style, '--ld-fs-body-sm');
  const fsCard = fontSizeToken(style, '--ld-fs-caption');

  const deckLabel: Record<string, string | number> = {
    position: 'left',
    align: 'right',
    verticalAlign: 'middle',
    distance: 10,
    width: 140,
    overflow: 'truncate',
    fontFamily,
    fontSize: fsDeck,
    fontWeight: 700,
    color: ink,
  };
  const chapterLabel: Record<string, string | number> = {
    position: 'left',
    align: 'right',
    verticalAlign: 'middle',
    distance: 9,
    width: 140,
    overflow: 'truncate',
    fontFamily,
    fontSize: fsChapter,
    fontWeight: 700,
    color: ink,
  };

  function cardNode(item: CardWithState): MindNode {
    const selected = item.card.id === props.selectedCardId;
    return {
      name: cardTitle(item),
      kind: 'card',
      cardId: item.card.id,
      symbolSize: selected ? 7 : 5,
      itemStyle: { color: selected ? accentStrong : muted },
      label: {
        position: 'right',
        align: 'left',
        verticalAlign: 'middle',
        distance: 9,
        width: 180,
        overflow: 'truncate',
        fontFamily,
        fontSize: fsCard,
        fontWeight: selected ? 700 : 400,
        color: selected ? accentStrong : textSoft,
      },
    };
  }

  const root: MindNode = {
    name: props.deck.name || '未命名技能系',
    kind: 'deck',
    symbolSize: 9,
    itemStyle: { color: accent },
    label: deckLabel,
  };

  if (props.chapters.length === 0) {
    root.children = props.items.map(cardNode);
    return root;
  }

  root.children = mindmapGroups.value.map((group) => ({
    name: group.name,
    kind: 'chapter',
    chapterKey: group.key,
    symbolSize: 7,
    itemStyle: { color: accent },
    label: chapterLabel,
    children: expandedChapterKeys.value.has(group.key)
      ? group.cards.map((entry) => cardNode(entry.item))
      : undefined,
  }));
  return root;
}

function onMindmapClick(params: ECElementEvent): void {
  if (mindmapSuppressClick) {
    mindmapSuppressClick = false;
    return;
  }
  const data = params.data as MindNode | undefined;
  if (!data) return;
  if (data.kind === 'deck') {
    toggleAllChapters();
    return;
  }
  if (data.kind === 'chapter' && data.chapterKey) {
    toggleChapterExpanded(data.chapterKey);
    return;
  }
  if (data.kind !== 'card' || !data.cardId) return;
  const item = props.items.find((entry) => entry.card.id === data.cardId);
  if (item) emit('select', item);
}

function renderMindmap(): void {
  if (props.viewMode !== 'mindmap') return;
  const el = mindmapRef.value;
  if (!el || el.clientWidth === 0) return;

  if (mindmapChart && mindmapChart.getDom() !== el) {
    mindmapChart.dispose();
    mindmapChart = null;
  }
  if (props.items.length === 0) {
    mindmapChart?.clear();
    return;
  }

  const style = getComputedStyle(el);
  const data = buildMindmapData(style);
  if (!data) return;

  if (!mindmapChart) {
    mindmapChart = init(el, undefined, { renderer: 'canvas' });
  }
  if (!mindmapClickBound) {
    mindmapChart.on('click', onMindmapClick);
    mindmapClickBound = true;
  }

  const ink = cssToken(style, '--ld-ink');
  const line = cssToken(style, '--ld-line');
  const surface = cssToken(style, '--ld-surface');
  const fontFamily = style.fontFamily;
  const fsCard = fontSizeToken(style, '--ld-fs-caption');

  const option: EChartsCoreOption = {
    animation: false,
    tooltip: {
      trigger: 'item',
      triggerOn: 'mousemove',
      confine: true,
      appendToBody: true,
      backgroundColor: surface,
      borderColor: line,
      borderWidth: 1,
      padding: [6, 8],
      textStyle: { color: ink, fontFamily, fontSize: fsCard },
      formatter: (params: unknown) =>
        (params as { data?: MindNode }).data?.name ?? '',
    },
    series: [
      {
        type: 'tree',
        data: [data],
        orient: 'LR',
        layout: 'orthogonal',
        edgeShape: 'curve',
        left: 120,
        right: 210,
        top: 24,
        bottom: 24,
        symbol: 'circle',
        initialTreeDepth: -1,
        expandAndCollapse: false,
        roam: false,
        lineStyle: { color: line, width: 1, curveness: 0.5 },
        label: {
          show: true,
          fontFamily,
          fontSize: fsCard,
          color: ink,
        },
        leaves: { label: { position: 'right', align: 'left' } },
        emphasis: { focus: 'none' },
      },
    ],
  };

  mindmapChart.resize({
    width: mindmapBaseWidth.value,
    height: mindmapBaseHeight.value,
  });
  mindmapChart.clear();
  mindmapChart.setOption(option, true);

  if (!mindmapCentered) {
    void nextTick(() => centerMindmapOnRoot());
    mindmapCentered = true;
  }
}

function centerMindmapOnRoot(): void {
  const scroller = mindmapScrollRef.value;
  if (!scroller) return;
  scroller.scrollLeft = 0;
  scroller.scrollTop = Math.max(
    0,
    (mindmapStageHeight.value - scroller.clientHeight) / 2,
  );
}

function scheduleMindmapRender(): void {
  void nextTick(() => renderMindmap());
}

function measureMindmapWidth(): void {
  const scroller = mindmapScrollRef.value;
  if (!scroller) return;
  const width = Math.max(640, scroller.clientWidth - 28);
  if (width === mindmapBaseWidth.value) return;
  mindmapBaseWidth.value = width;
  scheduleMindmapRender();
}

function applyMindmapZoom(
  nextZoom: number,
  focalX?: number,
  focalY?: number,
): void {
  const scroller = mindmapScrollRef.value;
  const clamped = Math.min(3, Math.max(0.6, nextZoom));
  if (!scroller || Math.abs(clamped - mindmapZoom.value) < 0.001) return;
  const rect = scroller.getBoundingClientRect();
  const px = focalX ?? rect.left + rect.width / 2;
  const py = focalY ?? rect.top + rect.height / 2;
  const contentX = (scroller.scrollLeft + px - rect.left) / mindmapZoom.value;
  const contentY = (scroller.scrollTop + py - rect.top) / mindmapZoom.value;
  mindmapZoom.value = clamped;
  void nextTick(() => {
    scroller.scrollLeft = contentX * clamped - (px - rect.left);
    scroller.scrollTop = contentY * clamped - (py - rect.top);
  });
}

function zoomMindmapBy(direction: -1 | 1): void {
  const factor = direction > 0 ? 1.2 : 1 / 1.2;
  applyMindmapZoom(mindmapZoom.value * factor);
}

function onMindmapWheel(event: WheelEvent): void {
  event.preventDefault();
  const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
  applyMindmapZoom(mindmapZoom.value * factor, event.clientX, event.clientY);
}

function onMindmapPointerDown(event: PointerEvent): void {
  if (event.button !== 0 || props.viewMode !== 'mindmap') return;
  const scroller = mindmapScrollRef.value;
  if (!scroller) return;
  mindmapPanStart = {
    x: event.clientX,
    y: event.clientY,
    left: scroller.scrollLeft,
    top: scroller.scrollTop,
  };
  mindmapPanMoved = false;
}

function onMindmapPointerMove(event: PointerEvent): void {
  if (!mindmapPanStart) return;
  const scroller = mindmapScrollRef.value;
  if (!scroller) return;
  const dx = event.clientX - mindmapPanStart.x;
  const dy = event.clientY - mindmapPanStart.y;
  if (!mindmapPanMoved && Math.hypot(dx, dy) > 4) {
    mindmapPanMoved = true;
    scroller.classList.add('is-panning');
  }
  if (!mindmapPanMoved) return;
  scroller.scrollLeft = mindmapPanStart.left - dx;
  scroller.scrollTop = mindmapPanStart.top - dy;
}

function onMindmapPointerUp(): void {
  if (!mindmapPanStart) return;
  const scroller = mindmapScrollRef.value;
  scroller?.classList.remove('is-panning');
  if (mindmapPanMoved) {
    mindmapSuppressClick = true;
    window.setTimeout(() => {
      mindmapSuppressClick = false;
    }, 0);
  }
  mindmapPanStart = null;
  mindmapPanMoved = false;
}

watch(
  [
    () => props.viewMode,
    () => props.items,
    () => props.chapters,
    () => props.selectedCardId,
    () => expandedChapterKeys.value,
  ],
  scheduleMindmapRender,
  { flush: 'post' },
);

watch(() => theme.theme, scheduleMindmapRender);

watch(
  () => props.viewMode,
  (mode) => {
    if (mode === 'list') {
      mindmapCentered = false;
      return;
    }
    mindmapCentered = false;
    if (poolFilter.value !== 'all') setPoolFilter('all');
    poolSelectedIds.value = [];
    poolAutoIds.value = [];
    scheduleMindmapRender();
  },
);

watch(
  () => props.deck?.id,
  () => {
    mindmapCentered = false;
    setPoolFilter('all');
    poolSelectedIds.value = [];
    poolAutoIds.value = [];
  },
);

watch(
  () => props.query,
  () => {
    poolSelectedIds.value = [];
    poolAutoIds.value = [];
  },
);

const cardScrollRef = ref<HTMLElement | null>(null);

const cardGroupKeys = computed(() => {
  const keys = new Map<string, string>();
  for (const group of chapterGroups.value) {
    for (const entry of group.cards) {
      keys.set(entry.item.card.id, group.key);
    }
  }
  return keys;
});

/** 折叠或筛选时列表顺序不等于真实顺序，先禁用拖拽，避免写回半截顺序。 */
const canReorder = computed(
  () =>
    !hasActiveFilter.value &&
    chapterGroups.value.every((group) => isGroupExpanded(group)),
);

/** 指针落点所在章节：拖动中章节容器不移动，直接用实时 rect 判断。 */
function chapterKeyAt(y: number): string {
  const root = cardScrollRef.value;
  if (!root) return '';
  const blocks = Array.from(
    root.querySelectorAll<HTMLElement>('.chapter-group'),
  );
  if (blocks.length === 0) return '';

  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  if (!first || !last) return '';

  const firstRect = first.getBoundingClientRect();
  if (y < firstRect.top) return first.dataset.chapterKey ?? '';

  for (const block of blocks) {
    const rect = block.getBoundingClientRect();
    if (y >= rect.top && y <= rect.bottom) {
      return block.dataset.chapterKey ?? '';
    }
  }
  return last.dataset.chapterKey ?? '';
}

const cardDragIds = computed(() =>
  canReorder.value
    ? chapterGroups.value.flatMap((group) =>
        group.cards.map((entry) => entry.item.card.id),
      )
    : [],
);

/** 被拖卡片只在自己的章节区间内换位，章节容器高度不变，避免布局回弹。 */
function cardDragBounds(cardId: string): { min: number; max: number } | null {
  const key = cardGroupKeys.value.get(cardId);
  if (!key) return null;
  const ids = cardDragIds.value;
  let min = -1;
  let max = -1;
  ids.forEach((id, index) => {
    if (cardGroupKeys.value.get(id) !== key) return;
    if (min < 0) min = index;
    max = index;
  });
  return min >= 0 ? { min, max } : null;
}

/** 跨章节投放：按目标章节卡片中点计算插入位置。 */
function dropIndexInChapter(
  chapterKey: string,
  movedId: string,
  y: number,
): number {
  const root = cardScrollRef.value;
  if (!root) return 0;
  const block = Array.from(
    root.querySelectorAll<HTMLElement>('.chapter-group'),
  ).find((group) => group.dataset.chapterKey === chapterKey);
  if (!block) return 0;
  const cards = Array.from(
    block.querySelectorAll<HTMLElement>('.card-item'),
  ).filter((item) => item.dataset.cardId !== movedId);
  return cards.filter((item) => {
    const rect = item.getBoundingClientRect();
    return y > rect.top + rect.height / 2;
  }).length;
}

const { draggingId, rowStyle, suppressClick, onPointerDown } = useDragReorder({
  root: () => cardScrollRef.value,
  rowSelector: '.card-item',
  ids: () => cardDragIds.value,
  bounds: (id) => cardDragBounds(id),
  commit: () => undefined,
  onDrop: async (orderedIds, movedId, point) => {
    const key = chapterKeyAt(point.y) || cardGroupKeys.value.get(movedId) || '';
    if (!key) return;

    const sourceKey = cardGroupKeys.value.get(movedId) ?? '';
    let index: number;
    if (key === sourceKey && orderedIds) {
      const movedIndex = orderedIds.indexOf(movedId);
      if (movedIndex < 0) return;
      index = orderedIds
        .slice(0, movedIndex)
        .filter((id) => cardGroupKeys.value.get(id) === key).length;
    } else {
      index = dropIndexInChapter(key, movedId, point.y);
    }

    await skill.moveCardToChapterAt(
      movedId,
      key === UNGROUPED_KEY ? null : key,
      index,
    );
  },
  gap: 4,
  ignoreSelector: '.ld-no-drag',
  virtual: true,
});

/** 指针当前所在的章节，仅用于高亮可投放的目标。 */
const hoverChapterKey = ref('');
const sourceChapterKey = computed(() =>
  draggingId.value ? (cardGroupKeys.value.get(draggingId.value) ?? '') : '',
);

function onWindowPointerMove(event: PointerEvent): void {
  if (!draggingId.value) return;
  const key = chapterKeyAt(event.clientY);
  if (key && key !== hoverChapterKey.value) hoverChapterKey.value = key;
}

watch(draggingId, (id) => {
  if (!id) hoverChapterKey.value = '';
});

onMounted(() => {
  window.addEventListener('pointermove', onWindowPointerMove, {
    passive: true,
  });
  void loadPoolQuota();
  window.addEventListener('pointermove', onMindmapPointerMove, {
    passive: true,
  });
  window.addEventListener('pointerup', onMindmapPointerUp);
  mindmapObserver = new ResizeObserver(() => {
    if (props.viewMode !== 'mindmap') return;
    const scroller = mindmapScrollRef.value;
    if (!scroller) return;
    const width = Math.max(640, scroller.clientWidth - 28);
    if (width !== mindmapBaseWidth.value) {
      mindmapBaseWidth.value = width;
      scheduleMindmapRender();
    } else {
      mindmapChart?.resize();
    }
  });
  if (mindmapScrollRef.value) mindmapObserver.observe(mindmapScrollRef.value);
  measureMindmapWidth();
  if (props.viewMode === 'mindmap') scheduleMindmapRender();
});

onUnmounted(() => {
  window.removeEventListener('pointermove', onWindowPointerMove);
  window.removeEventListener('pointermove', onMindmapPointerMove);
  window.removeEventListener('pointerup', onMindmapPointerUp);
  mindmapObserver?.disconnect();
  mindmapObserver = null;
  mindmapChart?.dispose();
  mindmapChart = null;
});

/** 拖动中只调整当前章节内的顺序，卡片不会提前换组。 */

function onCardClick(item: CardWithState): void {
  if (suppressClick()) return;
  emit('select', item);
}

/** 左侧章节导航：展开目标面板并滚动到可见位置。 */
let lastJumpNonce = 0;
watch(
  () => props.chapterJump?.nonce,
  () => {
    const jump = props.chapterJump;
    if (!jump || jump.nonce === lastJumpNonce) return;
    lastJumpNonce = jump.nonce;
    if (collapsed.value.has(jump.chapterId)) {
      const next = new Set(collapsed.value);
      next.delete(jump.chapterId);
      collapsed.value = next;
    }
    void nextTick(() => {
      const body = document.getElementById(`chapter-body-${jump.chapterId}`);
      body?.closest('.chapter-group')?.scrollIntoView({ block: 'start' });
    });
  },
  { flush: 'post' },
);

function isOverdue(item: CardWithState): boolean {
  return item.state.due_at !== null && item.state.due_at <= Date.now();
}
</script>

<template>
  <section class="card-pane">
    <template v-if="deck">
      <div class="card-pane-head">
        <div class="card-pane-title">
          <span class="deck-title">{{ deck.name }}</span>
          <span
            class="pool-quota"
            :title="`今日新学 ${quota.used}/${quota.limit}；今日已加入 ${addedToday} 张。加入卡池不占新学额度，实际每天按 ${quota.limit} 张出卡。`"
          >
            今日 {{ quota.used }}/{{ quota.limit }} · 已加入 {{ addedToday }} 张
          </span>
        </div>
        <div class="card-pane-actions">
          <PixelButton
            size="sm"
            variant="ghost"
            aria-label="新建章节"
            @click="emit('createChapter')"
          >
            <PixelIcon name="plus" :size="14" aria-hidden="true" />
            章节
          </PixelButton>
          <PixelButton size="sm" aria-label="新建卡片" @click="emit('create')">
            <PixelIcon name="plus" :size="14" aria-hidden="true" />
            卡片
          </PixelButton>
        </div>
      </div>

      <div class="card-tools-row">
        <div class="search-field">
          <PixelIcon
            class="search-field-icon"
            name="search"
            :size="15"
            aria-hidden="true"
          />
          <input
            class="text-input search-input"
            :value="query"
            type="search"
            placeholder="搜索卡片"
            aria-label="搜索卡片"
            autocomplete="off"
            spellcheck="false"
            @input="
              emit('update:query', ($event.target as HTMLInputElement).value)
            "
          />
        </div>
        <div
          ref="viewSegRef"
          class="segmented view-seg"
          role="group"
          aria-label="卡片展示方式"
        >
          <button
            type="button"
            class="segmented-item"
            :class="{ 'is-active': viewMode === 'list' }"
            title="列表模式"
            aria-label="列表模式"
            :aria-pressed="viewMode === 'list'"
            @click="emit('update:viewMode', 'list')"
          >
            <PixelIcon
              name="list"
              :size="16"
              :tone="viewMode === 'list' ? 'on-accent' : 'soft'"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="segmented-item"
            :class="{ 'is-active': viewMode === 'mindmap' }"
            title="思维导图模式"
            aria-label="思维导图模式"
            :aria-pressed="viewMode === 'mindmap'"
            @click="emit('update:viewMode', 'mindmap')"
          >
            <PixelIcon
              name="cards"
              :size="16"
              :tone="viewMode === 'mindmap' ? 'on-accent' : 'soft'"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      <div v-show="viewMode === 'list'" class="pool-toolbar">
        <div class="pool-tools" role="group" aria-label="学习卡池筛选">
          <button type="button" class="pool-tool" @click="toggleAllPool">
            <span
              class="pool-tool-check"
              :class="{
                'is-checked': allPoolSelected,
                'is-partial': !allPoolSelected && selectedPoolCount > 0,
              }"
              aria-hidden="true"
            >
              <PixelIcon
                v-if="allPoolSelected"
                name="check"
                :size="11"
                tone="on-accent"
                aria-hidden="true"
              />
              <PixelIcon
                v-else-if="selectedPoolCount > 0"
                name="minus"
                :size="11"
                tone="on-accent"
                aria-hidden="true"
              />
            </span>
            {{ allPoolSelected ? '取消全选' : '全选' }}
          </button>
          <template v-if="poolFilter !== 'in'">
            <button type="button" class="pool-tool" @click="fillPool('order')">
              顺选
            </button>
            <button type="button" class="pool-tool" @click="fillPool('random')">
              随机
            </button>
          </template>
        </div>
        <div class="pool-toolbar-end">
          <span class="pool-toolbar-count">
            {{
              selectedPoolCount > 0
                ? `已选 ${selectedPoolCount} 张`
                : `共 ${items.length} 张 · 在学 ${inPoolCount}`
            }}
          </span>
          <button
            type="button"
            class="pool-apply"
            :disabled="selectedPoolCount === 0 || poolBusy"
            @click="applyPool"
          >
            {{
              poolFilter === 'in'
                ? `移出学习 ${selectedPoolCount} 张`
                : `加入学习 ${selectedPoolCount} 张`
            }}
          </button>
        </div>
      </div>

      <div
        v-show="viewMode === 'list'"
        class="pool-tabs"
        role="tablist"
        aria-label="学习卡池分类"
      >
        <button
          type="button"
          class="pool-tab"
          :class="{ 'is-active': poolFilter === 'all' }"
          role="tab"
          :aria-selected="poolFilter === 'all'"
          @click="setPoolFilter('all')"
        >
          全部
          <span class="pool-tab-count">{{ items.length }}</span>
        </button>
        <button
          type="button"
          class="pool-tab"
          :class="{ 'is-active': poolFilter === 'in' }"
          role="tab"
          :aria-selected="poolFilter === 'in'"
          @click="setPoolFilter('in')"
        >
          在学
          <span class="pool-tab-count">{{ inPoolCount }}</span>
        </button>
        <button
          type="button"
          class="pool-tab"
          :class="{ 'is-active': poolFilter === 'out' }"
          role="tab"
          :aria-selected="poolFilter === 'out'"
          @click="setPoolFilter('out')"
        >
          未学
          <span class="pool-tab-count">{{ unselectedCount }}</span>
        </button>
      </div>

      <div
        v-if="viewMode === 'list' && poolWarning"
        class="pool-warning"
        role="status"
      >
        {{ poolWarning }}
      </div>

      <div v-show="viewMode === 'mindmap'" class="mindmap-tools">
        <button
          type="button"
          class="mindmap-tool"
          aria-label="缩小"
          title="缩小"
          @click="zoomMindmapBy(-1)"
        >
          <PixelIcon name="minus" :size="14" aria-hidden="true" />
        </button>
        <span class="mindmap-zoom">{{ mindmapZoomPercent }}</span>
        <button
          type="button"
          class="mindmap-tool"
          aria-label="放大"
          title="放大"
          @click="zoomMindmapBy(1)"
        >
          <PixelIcon name="plus" :size="14" aria-hidden="true" />
        </button>
        <button
          v-if="hasMindmapChapters"
          type="button"
          class="mindmap-tool mindmap-expand"
          :aria-expanded="allChaptersExpanded"
          :title="allChaptersExpanded ? '收起全部章节' : '展开全部章节'"
          @click="toggleAllChapters"
        >
          <PixelIcon
            :name="allChaptersExpanded ? 'chevron-right' : 'chevron-down'"
            :size="14"
            aria-hidden="true"
          />
          {{ allChaptersExpanded ? '收起' : '展开' }}
        </button>
      </div>

      <div v-show="viewMode === 'list'" ref="cardScrollRef" class="card-scroll">
        <div
          v-if="listSourceItems.length === 0 && hasActiveFilter"
          class="empty"
        >
          没有符合条件的卡片。
        </div>

        <div
          v-for="group in chapterGroups"
          :key="group.key"
          class="chapter-group"
          :class="{
            'is-drop-target':
              draggingId &&
              hoverChapterKey === group.key &&
              group.key !== sourceChapterKey,
          }"
          :data-chapter-key="group.key"
        >
          <div v-if="group.chapter || chapters.length > 0" class="chapter-head">
            <button
              v-if="groupSelectableCount(group) > 0"
              type="button"
              class="chapter-check"
              :class="{
                'is-checked': groupAllSelected(group),
                'is-partial': groupSomeSelected(group),
              }"
              :aria-pressed="groupAllSelected(group)"
              :aria-label="`选择章节：${group.name}`"
              @click.stop="toggleGroupPool(group)"
            >
              <PixelIcon
                v-if="groupAllSelected(group)"
                name="check"
                :size="12"
                tone="on-accent"
                aria-hidden="true"
              />
              <PixelIcon
                v-else-if="groupSomeSelected(group)"
                name="minus"
                :size="12"
                tone="on-accent"
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              class="chapter-toggle"
              :aria-expanded="isGroupExpanded(group)"
              :aria-controls="`chapter-body-${group.key}`"
              @click="toggleChapter(group.key)"
            >
              <PixelIcon
                class="chapter-chevron"
                :name="
                  isGroupExpanded(group) ? 'chevron-down' : 'chevron-right'
                "
                :size="14"
                aria-hidden="true"
              />
              <span class="chapter-name">{{ group.name }}</span>
              <span class="chapter-count">{{ group.count }}</span>
            </button>
            <button
              v-if="group.chapter"
              type="button"
              class="chapter-menu-btn"
              :aria-label="`章节菜单：${group.name}`"
              :title="`章节菜单：${group.name}`"
              @click="openChapterMenu(group.chapter.id, $event)"
            >
              <PixelIcon name="more" :size="14" aria-hidden="true" />
            </button>
          </div>

          <div
            v-show="isGroupExpanded(group)"
            :id="`chapter-body-${group.key}`"
            class="chapter-body"
          >
            <div v-if="group.cards.length === 0" class="chapter-empty">
              {{ chapters.length ? '本章节还没有卡片。' : '还没有卡片。' }}
            </div>
            <div
              v-for="entry in group.cards"
              :key="entry.item.card.id"
              class="card-item"
              :class="{
                'is-active': entry.item.card.id === selectedCardId,
                'is-sortable': canReorder,
                'is-dragging': entry.item.card.id === draggingId,
              }"
              :style="rowStyle(entry.item.card.id)"
              :data-card-id="entry.item.card.id"
              :title="
                canReorder ? '拖动可调整卡片顺序或移入其他章节' : undefined
              "
              @pointerdown="onPointerDown(entry.item.card.id, $event)"
            >
              <button
                v-if="isPoolSelectable(entry.item)"
                type="button"
                class="card-check ld-no-drag"
                :class="{
                  'is-checked': selectedPoolSet.has(entry.item.card.id),
                }"
                :aria-pressed="selectedPoolSet.has(entry.item.card.id)"
                :aria-label="`${
                  selectedPoolSet.has(entry.item.card.id) ? '取消选择' : '选择'
                }：${entry.front}`"
                @click.stop="togglePoolCard(entry.item.card.id)"
              >
                <PixelIcon
                  v-if="selectedPoolSet.has(entry.item.card.id)"
                  name="check"
                  :size="12"
                  tone="on-accent"
                  aria-hidden="true"
                />
              </button>
              <span
                v-else-if="entry.item.state.in_study_pool === 1"
                class="card-pie"
                :class="pieClass(entry.item)"
                :style="pieStyle(entry.item)"
                aria-hidden="true"
              />
              <span v-else class="card-check-space" aria-hidden="true" />

              <span
                v-if="
                  isPoolSelectable(entry.item) &&
                  entry.item.state.in_study_pool === 1
                "
                class="card-pie"
                :class="pieClass(entry.item)"
                :style="pieStyle(entry.item)"
                aria-hidden="true"
              />

              <span class="card-star" aria-hidden="true">
                <PixelIcon
                  v-if="entry.item.card.is_favorite === 1"
                  class="star"
                  name="star"
                  :size="12"
                  aria-hidden="true"
                />
              </span>

              <button
                type="button"
                class="card-main"
                @click="onCardClick(entry.item)"
              >
                <span class="card-title-row">
                  <span class="card-item-front">{{
                    entry.front || '（图片卡）'
                  }}</span>
                </span>
                <span
                  v-if="entry.item.state.review_count > 0"
                  class="card-item-meta"
                >
                  <span
                    class="card-due"
                    :class="{ 'is-overdue': isOverdue(entry.item) }"
                  >
                    {{ dueLabelOf(entry.item.state, poolNow) }}
                  </span>
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div
        v-show="viewMode === 'mindmap'"
        ref="mindmapScrollRef"
        class="mindmap-scroll"
        @wheel="onMindmapWheel"
        @pointerdown="onMindmapPointerDown"
      >
        <div
          class="mindmap-stage"
          :style="{
            width: `${mindmapStageWidth}px`,
            height: `${mindmapStageHeight}px`,
          }"
        >
          <div
            v-show="items.length > 0"
            ref="mindmapRef"
            class="mindmap-canvas"
            :style="{
              width: `${mindmapBaseWidth}px`,
              height: `${mindmapBaseHeight}px`,
              transform: `scale(${mindmapZoom})`,
            }"
          ></div>
        </div>
        <div v-if="items.length === 0" class="empty">
          {{
            hasActiveFilter ? '没有符合条件的卡片。' : '这个技能系还没有卡片。'
          }}
        </div>
      </div>
    </template>

    <div v-else class="empty">
      <div class="empty-title">选择左侧技能系</div>
    </div>

    <LdToast v-if="toast" :text="toast.text" />
  </section>
</template>

<style scoped>
.card-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  width: auto;
  min-width: 292px;
  min-height: 0;
}

.card-pane-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  padding: 12px 14px 6px;
}

.card-pane-title {
  flex: 1 1 200px;
  min-width: 0;
}

.card-pane-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.deck-title {
  display: block;
  overflow: hidden;
  font-size: var(--ld-fs-body);
  font-weight: 700;
  color: var(--ld-ink);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.card-tools-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 14px 2px;
}

.view-seg {
  flex: none;
  background-color: transparent;
  border-color: transparent;
}

.view-seg .segmented-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 26px;
  padding: 0 6px;
}

.search-field {
  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 0;
}

.search-field-icon {
  position: absolute;
  left: 11px;
  background-color: var(--ld-muted);
  pointer-events: none;
}

.search-input {
  flex: 1;
  height: 32px;
  min-width: 0;
  padding: 0 12px 0 33px;
  font-size: var(--ld-fs-body-sm);
  background-color: var(--ld-bg-alt);
  border-color: transparent;
}

.search-input:hover {
  border-color: var(--ld-line);
}

.search-input:focus {
  background-color: var(--ld-surface);
  border-color: var(--ld-accent);
}

/* 章节折叠面板：标题行就是章节名，卡片收在下面。 */
.chapter-group {
  padding-bottom: 0;
}

.chapter-group.is-drop-target {
  outline: 2px dashed var(--ld-accent);
  outline-offset: 2px;
}

.chapter-group.is-drop-target .chapter-head {
  background-color: var(--ld-accent-soft);
}

.chapter-group + .chapter-group {
  margin-top: 2px;
  border-top: 1px solid var(--ld-line);
}

.chapter-head {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 36px;
  margin-top: 0;
  padding: 0 8px 0 6px;
  border: 0;
  border-radius: 0;
}

.chapter-check {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-left: 2px;
  padding: 0;
  background-color: transparent;
  border: 2px solid var(--ld-line);
  cursor: pointer;
}

.chapter-check.is-checked,
.chapter-check.is-partial {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.chapter-check :deep(.pxi) {
  background-color: var(--ld-on-accent);
}

.chapter-toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 32px;
  padding: 0 4px;
  background: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  text-align: left;
  color: var(--ld-text-soft);
  cursor: pointer;
}

.chapter-toggle:hover {
  color: var(--ld-ink);
}

.chapter-chevron {
  background-color: currentColor;
}

.chapter-name {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  color: var(--ld-text-soft);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.chapter-toggle:hover .chapter-name {
  color: var(--ld-ink);
}

.chapter-count {
  flex: none;
  margin-left: 2px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.chapter-menu-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background-color: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  color: var(--ld-muted);
  opacity: 0;
  cursor: pointer;
}

.chapter-head:hover .chapter-menu-btn,
.chapter-menu-btn:focus-visible {
  opacity: 1;
}

.chapter-menu-btn:hover,
.chapter-menu-btn:focus-visible {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
}

.chapter-menu-btn :deep(.pxi) {
  background-color: currentColor;
}

.chapter-body {
  padding: 0 0 6px;
}

.chapter-empty {
  padding: 8px 12px 10px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.pool-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 4px 14px 2px;
}

.pool-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
}

.pool-tool {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding: 0 8px;
  background-color: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.pool-tool:hover {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
}

.pool-tool-check {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border: 2px solid var(--ld-line);
  background-color: transparent;
}

.pool-tool-check.is-checked,
.pool-tool-check.is-partial {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.pool-toolbar-end {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}

.pool-toolbar-count {
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.pool-apply {
  min-height: 26px;
  padding: 0 12px;
  background-color: var(--ld-accent);
  border: 0;
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-caption);
  font-weight: 600;
  color: var(--ld-on-accent);
  cursor: pointer;
}

.pool-apply:hover:not(:disabled) {
  background-color: var(--ld-accent-dark);
}

.pool-apply:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 卡池分类：整行等分的下划线标签，替代原来的胶囊按钮。 */
.pool-tabs {
  display: flex;
  padding: 0 14px;
  border-bottom: 1px solid var(--ld-line);
}

.pool-tab {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  margin-bottom: -1px;
  padding: 0 4px;
  background-color: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
  font: inherit;
  font-size: var(--ld-fs-caption);
  font-weight: 600;
  color: var(--ld-text-soft);
  cursor: pointer;
}

.pool-tab:hover {
  color: var(--ld-ink);
  background-color: color-mix(in srgb, var(--ld-hover) 60%, transparent);
}

.pool-tab.is-active {
  color: var(--ld-accent-deep);
  border-bottom-color: var(--ld-accent);
}

.pool-tab-count {
  font-size: var(--ld-fs-micro);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.pool-quota {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--ld-muted);
}

.pool-warning {
  margin: 0 14px 6px;
  padding: 5px 8px;
  font-size: var(--ld-fs-micro);
  line-height: 1.5;
  color: var(--ld-warn-deep);
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-warn);
}

.card-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 8px 24px;
}

.card-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 40px;
  padding: 0 10px 0 6px;
  background-color: transparent;
  border: 0;
  border-radius: 0;
  text-align: left;
}

.card-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 38px;
  padding: 0;
  background: transparent;
  border: 0;
  font: inherit;
  text-align: left;
  color: inherit;
  cursor: pointer;
}

.card-check {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-top: 0;
  padding: 0;
  background-color: transparent;
  border: 2px solid var(--ld-line);
  cursor: pointer;
}

.card-check.is-checked {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.card-check :deep(.pxi) {
  background-color: var(--ld-on-accent);
}

.card-check-space {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 0;
}

/* 收藏星标固定占位，紧跟勾选列，未收藏也保持标题左缘对齐。 */
.card-star {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 18px;
}

.card-pie {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 0;
  background-color: var(--ld-panel);
  border: 2px solid var(--ld-success);
  border-radius: 50%;
}

.card-pie.is-soon {
  border-color: var(--ld-warn);
}

.card-pie.is-due {
  border-color: var(--ld-danger);
}

.card-pie.is-new {
  position: relative;
}

.card-pie.is-new::after {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background-color: var(--ld-success);
}

.card-due {
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.card-due.is-overdue {
  color: var(--ld-danger-text);
}

.card-item + .card-item {
  margin-top: 0;
}

.card-item.is-sortable {
  cursor: grab;
}

.card-item.is-dragging {
  position: relative;
  z-index: 20;
  background-color: var(--ld-surface);
  box-shadow:
    var(--ld-drag-shadow),
    inset 3px 0 0 var(--ld-accent);
  will-change: transform;
}

.card-item:hover {
  background-color: var(--ld-hover);
}

.card-item.is-active {
  background-color: color-mix(in srgb, var(--ld-accent) 8%, var(--ld-hover));
  box-shadow: inset 3px 0 0 var(--ld-accent);
}

.card-item-front {
  display: block;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 600;
  color: var(--ld-ink);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.card-title-row {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

/* 思维导图：ECharts 树从技能系向右展开，外部滚动 + CSS 缩放 + 拖拽平移。 */
.mindmap-tools {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  padding: 0 14px 6px;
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

.mindmap-expand {
  margin-left: 8px;
  color: var(--ld-accent-deep);
}

.mindmap-zoom {
  min-width: 42px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--ld-muted);
}

.mindmap-scroll {
  position: relative;
  flex: 1;
  min-height: 0;
  padding: 6px 14px 24px;
  overflow: auto;
  cursor: grab;
  user-select: none;
}

.mindmap-scroll.is-panning {
  cursor: grabbing;
}

.mindmap-stage {
  position: relative;
}

.mindmap-canvas {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
}

.mindmap-scroll .empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 220px;
}

.card-item-meta {
  display: flex;
  flex: none;
  align-items: center;
  gap: 5px;
  margin-top: 0;
  margin-left: auto;
}

.star {
  flex: none;
  background-color: var(--ld-warn);
}
</style>
