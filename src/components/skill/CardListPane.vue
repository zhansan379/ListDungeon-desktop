<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import { useSegmentedThumb } from '@/composables/useSegmentedThumb';
import { useSkillStore } from '@/stores/skill';
import type { CardWithState } from '@/data/services/skillService';
import type { DeckRow } from '@/data/rows';
import type { LevelInfo } from '@/domain/types';
import type { CardFilterKey } from '@/utils/cardFilter';
import { dueLabelOf } from '@/utils/cardFormat';
import {
  plainFlashcardText,
  splitAnswerLineText,
} from '@/utils/flashcardMarkdown';

type CardViewMode = 'list' | 'preview';

const props = defineProps<{
  deck: DeckRow | null;
  deckLevel: LevelInfo | null;
  deckXp: number;
  cardCount: number;
  items: CardWithState[];
  chapters: DeckRow[];
  selectedCardId: string;
  query: string;
  filter: CardFilterKey;
  viewMode: CardViewMode;
  chapterJump: { chapterId: string; nonce: number } | null;
}>();

const emit = defineEmits<{
  'update:query': [value: string];
  'update:filter': [value: CardFilterKey];
  'update:viewMode': [value: CardViewMode];
  select: [item: CardWithState];
  create: [];
  openPool: [];
  startReview: [];
  addChapter: [];
  chapterMenu: [chapterId: string, event: MouseEvent];
}>();

const skill = useSkillStore();

const filterOptions: Array<{ key: CardFilterKey; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'new', label: '新卡' },
  { key: 'due', label: '到期' },
  { key: 'weak', label: '薄弱' },
  { key: 'mastered', label: '掌握' },
  { key: 'favorite', label: '收藏' },
];

const viewSegRef = ref<HTMLElement | null>(null);
useSegmentedThumb(viewSegRef);

/** 预览模式只取纯文本，正反面各截两行；完整内容留给右侧详情。 */
function previewText(item: CardWithState): { front: string; back: string } {
  const split = splitAnswerLineText(item.card.front);
  const front = plainFlashcardText(split ? split.question : item.card.front);
  const back = plainFlashcardText(
    [split?.answer ?? '', item.card.back]
      .filter((part) => part.trim() !== '')
      .join(' '),
  );
  return { front, back };
}

const UNGROUPED_KEY = '__ungrouped';

interface ChapterGroup {
  key: string;
  chapter: DeckRow | null;
  name: string;
  count: number;
  cards: Array<{ item: CardWithState; front: string; back: string }>;
}

const hasActiveFilter = computed(
  () => props.query.trim() !== '' || props.filter !== 'all',
);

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

  for (const item of props.items) {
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
      cards: items.map((item) => ({ item, ...previewText(item) })),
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

const {
  order: dragOrder,
  draggingId,
  rowStyle,
  suppressClick,
  onPointerDown,
} = useDragReorder({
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
});

onUnmounted(() => {
  window.removeEventListener('pointermove', onWindowPointerMove);
});

/** 拖动中只调整当前章节内的顺序，卡片不会提前换组。 */
const displayChapterGroups = computed(() => {
  const order = dragOrder.value;
  if (!order) return chapterGroups.value;
  const rank = new Map(order.map((id, index) => [id, index]));
  return chapterGroups.value.map((group) => ({
    ...group,
    cards: group.cards
      .slice()
      .sort(
        (a, b) =>
          (rank.get(a.item.card.id) ?? 0) - (rank.get(b.item.card.id) ?? 0),
      ),
  }));
});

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
          <span v-if="deckLevel" class="deck-sub">
            Lv.{{ deckLevel.level }} · {{ deckXp }} XP · {{ cardCount }} 张
          </span>
        </div>
        <div class="card-pane-actions">
          <PixelButton size="sm" variant="ghost" @click="emit('openPool')">
            学习卡池
          </PixelButton>
          <PixelButton size="sm" @click="emit('startReview')">
            复习本系
          </PixelButton>
        </div>
      </div>

      <div class="card-tools-row">
        <input
          class="text-input search-input"
          :value="query"
          placeholder="搜索卡片"
          @input="
            emit('update:query', ($event.target as HTMLInputElement).value)
          "
        />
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
            :class="{ 'is-active': viewMode === 'preview' }"
            title="缩略预览模式"
            aria-label="缩略预览模式"
            :aria-pressed="viewMode === 'preview'"
            @click="emit('update:viewMode', 'preview')"
          >
            <PixelIcon
              name="cards"
              :size="16"
              :tone="viewMode === 'preview' ? 'on-accent' : 'soft'"
              aria-hidden="true"
            />
          </button>
        </div>
        <PixelButton size="sm" variant="ghost" @click="emit('create')">
          <PixelIcon name="plus" :size="14" aria-hidden="true" />
          卡片
        </PixelButton>
      </div>

      <div class="filter-row">
        <button
          v-for="option in filterOptions"
          :key="option.key"
          type="button"
          class="filter-chip"
          :class="{ 'is-active': filter === option.key }"
          @click="emit('update:filter', option.key)"
        >
          {{ option.label }}
        </button>
        <button
          type="button"
          class="chapter-add-btn"
          title="新建章节"
          aria-label="新建章节"
          @click="emit('addChapter')"
        >
          <PixelIcon name="plus" :size="12" aria-hidden="true" />
          章节
        </button>
      </div>

      <div
        ref="cardScrollRef"
        class="card-scroll"
        :class="{ 'is-preview': viewMode === 'preview' }"
      >
        <div v-if="items.length === 0 && hasActiveFilter" class="empty">
          没有符合条件的卡片。
        </div>

        <div
          v-for="group in displayChapterGroups"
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
            <button
              v-for="entry in group.cards"
              :key="entry.item.card.id"
              type="button"
              class="card-item"
              :class="{
                'is-active': entry.item.card.id === selectedCardId,
                'is-preview': viewMode === 'preview',
                'is-sortable': canReorder,
                'is-dragging': entry.item.card.id === draggingId,
              }"
              :style="rowStyle(entry.item.card.id)"
              :data-card-id="entry.item.card.id"
              :title="
                canReorder ? '拖动可调整卡片顺序或移入其他章节' : undefined
              "
              @click="onCardClick(entry.item)"
              @pointerdown="onPointerDown(entry.item.card.id, $event)"
            >
              <template v-if="viewMode === 'preview'">
                <span class="preview-face">
                  <span class="preview-face-label">正面</span>
                  <span class="preview-face-text">{{
                    entry.front || '—'
                  }}</span>
                </span>
                <span class="preview-face is-back">
                  <span class="preview-face-label">背面</span>
                  <span class="preview-face-text">{{ entry.back || '—' }}</span>
                </span>
              </template>
              <span v-else class="card-item-front">{{
                entry.front || '（图片卡）'
              }}</span>
              <span class="card-item-meta">
                <span
                  class="chip"
                  :class="{
                    'is-accent': entry.item.state.review_count === 0,
                    'is-danger': isOverdue(entry.item),
                  }"
                >
                  {{ dueLabelOf(entry.item.state) }}
                </span>
                <span v-if="entry.item.state.in_study_pool !== 1" class="chip"
                  >未学习</span
                >
                <PixelIcon
                  v-if="entry.item.card.is_favorite === 1"
                  class="star"
                  name="star"
                  :size="12"
                  aria-hidden="true"
                />
              </span>
            </button>
          </div>
        </div>
      </div>
    </template>

    <div v-else class="empty">
      <div class="empty-title">选择左侧技能系</div>
    </div>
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
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px 6px;
}

.card-pane-title {
  min-width: 0;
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

.deck-sub {
  display: block;
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.card-pane-actions {
  display: flex;
  flex-shrink: 0;
  gap: 6px;
}

.card-tools-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 14px;
}

.view-seg .segmented-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 26px;
  padding: 0 6px;
}

.search-input {
  flex: 1;
  height: 30px;
  min-width: 0;
  font-size: var(--ld-fs-caption);
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 6px 14px 2px;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 1px 8px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: 999px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.filter-chip.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-stroke);
  color: var(--ld-on-accent);
}

.chapter-add-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 24px;
  padding: 2px 6px;
  background: transparent;
  border: none;
  font-size: var(--ld-fs-micro);
  color: var(--ld-accent-deep);
  cursor: pointer;
}

.chapter-add-btn:hover {
  text-decoration: underline;
}

.chapter-add-btn :deep(.pxi) {
  background-color: currentColor;
}

/* 章节折叠面板：标题行就是章节名，卡片收在下面。 */
.chapter-group {
  padding-bottom: 2px;
}

.chapter-group.is-drop-target {
  outline: 2px dashed var(--ld-accent);
  outline-offset: 2px;
}

.chapter-group.is-drop-target .chapter-head {
  border-color: var(--ld-accent);
  background-color: var(--ld-accent-soft);
}

.chapter-group + .chapter-group {
  margin-top: 6px;
  border-top: 1px dashed var(--ld-line);
}

.chapter-head {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-top: 4px;
  padding: 0 2px 0 4px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.chapter-toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 30px;
  padding: 2px 4px;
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
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  color: var(--ld-ink);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.chapter-count {
  flex: none;
  min-width: 20px;
  padding: 0 5px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--ld-muted);
  background-color: var(--ld-panel);
  border: 1px solid var(--ld-line);
  border-radius: 999px;
}

.chapter-menu-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: transparent;
  border: 0;
  color: var(--ld-faint);
  cursor: pointer;
  opacity: 0;
}

.chapter-head:hover .chapter-menu-btn,
.chapter-head:focus-within .chapter-menu-btn {
  opacity: 1;
}

.chapter-menu-btn:hover {
  color: var(--ld-ink);
}

.chapter-menu-btn :deep(.pxi) {
  background-color: currentColor;
}

.chapter-body {
  padding: 5px 0 2px;
}

.chapter-empty {
  padding: 8px 4px 10px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.card-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px 14px 24px;
}

.card-item {
  display: block;
  width: 100%;
  padding: 8px 10px;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid transparent;
  border-radius: var(--ld-radius);
  text-align: left;
  cursor: pointer;
}

.card-item + .card-item {
  margin-top: 4px;
}

.card-item.is-sortable {
  cursor: grab;
}

.card-item.is-dragging {
  position: relative;
  z-index: 20;
  background-color: var(--ld-surface);
  border-color: var(--ld-accent);
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

.card-item:hover {
  border-color: var(--ld-line);
}

.card-item.is-active {
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.card-item-front {
  display: block;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 缩略预览：一个小窗里上下同时露出正反面，只做扫读，详细内容留在右侧。 */
.card-scroll.is-preview {
  padding-top: 8px;
}

.card-item.is-preview {
  padding: 0 10px 8px;
}

.card-item.is-preview + .card-item.is-preview {
  margin-top: 6px;
}

.preview-face {
  display: block;
  padding: 7px 0 6px;
}

.preview-face.is-back {
  border-top: 1px dashed var(--ld-line);
}

.preview-face-label {
  display: block;
  font-size: var(--ld-fs-micro);
  letter-spacing: 1px;
  color: var(--ld-faint);
}

.preview-face-text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  margin-top: 2px;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.5;
  color: var(--ld-text);
  white-space: normal;
  word-break: break-word;
}

.preview-face.is-back .preview-face-text {
  color: var(--ld-text-soft);
}

.card-item.is-preview.is-active .preview-face-label {
  color: var(--ld-accent-deep);
}

.card-item.is-preview.is-active .preview-face-text {
  color: var(--ld-ink);
}

.card-item.is-preview.is-active .preview-face.is-back {
  border-top-color: var(--ld-accent-strong);
}

.card-item.is-preview .card-item-meta {
  margin-top: 0;
  padding-top: 6px;
  border-top: 1px solid var(--ld-line);
}

.card-item.is-preview.is-active .card-item-meta {
  border-top-color: var(--ld-accent-strong);
}

.card-item-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 4px;
}

.star {
  background-color: var(--ld-warn);
}
</style>
