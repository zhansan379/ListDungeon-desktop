<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import DeckChapterList from './DeckChapterList.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { useDeckStore } from '@/stores/deck';
import type { DeckSummary } from '@/data/services/deckService';

const props = defineProps<{
  groupKey: string;
  groupId: string | null;
  decks: DeckSummary[];
  selectedDeckId: string;
  expandedDeckIds: string[];
  activeChapterId: string;
  /** 搜索过滤后禁用排序，避免只写回部分顺序。 */
  reorderEnabled: boolean;
}>();

const emit = defineEmits<{
  select: [deckId: string];
  selectChapter: [deckId: string, chapterId: string];
  deckMenu: [deckId: string, event: MouseEvent];
  toggleDeck: [deckId: string];
  dragHover: [sourceKey: string, targetKey: string];
}>();

const deckStore = useDeckStore();
const { t } = useI18n();
const { labels, showXp } = useUiMode();
const listRef = ref<HTMLElement | null>(null);

/** 从指针位置找分组块：分组容器在拖动中不发生高度变化，可以直接用 rect。 */
function groupBlockAt(y: number): HTMLElement | null {
  const root = listRef.value?.closest('.deck-scroll');
  if (!root) return null;
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('.group-block'));
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  if (!first || !last) return null;
  if (y < first.getBoundingClientRect().top) return first;
  for (const block of blocks) {
    const rect = block.getBoundingClientRect();
    if (y >= rect.top && y <= rect.bottom) return block;
  }
  return last;
}

const { draggingId, rowStyle, suppressClick, onPointerDown } = useDragReorder({
  root: () => listRef.value,
  rowSelector: '.deck-block',
  ids: () =>
    props.reorderEnabled ? props.decks.map((item) => item.deck.id) : [],
  commit: () => undefined,
  onDrop: async (orderedIds, movedId, point) => {
    const target = groupBlockAt(point.y);
    const targetKey = target?.dataset.groupKey || props.groupKey;

    if (targetKey === props.groupKey) {
      if (orderedIds) await deckStore.reorderDeckItems(orderedIds);
      return;
    }

    await deckStore.moveDeckIntoGroup(movedId, target?.dataset.groupId || null);
  },
  gap: 2,
  ignoreSelector: '.deck-toggle',
  virtual: true,
});

let lastHoverKey = '';

function onWindowPointerMove(event: PointerEvent): void {
  if (!draggingId.value) return;
  const target = groupBlockAt(event.clientY);
  const key = target?.dataset.groupKey || props.groupKey;
  if (key === lastHoverKey) return;
  lastHoverKey = key;
  emit('dragHover', props.groupKey, key);
}

watch(draggingId, (id) => {
  if (id || !lastHoverKey) return;
  lastHoverKey = '';
  emit('dragHover', props.groupKey, '');
});

onMounted(() => {
  window.addEventListener('pointermove', onWindowPointerMove, {
    passive: true,
  });
});

onUnmounted(() => {
  window.removeEventListener('pointermove', onWindowPointerMove);
  emit('dragHover', props.groupKey, '');
});

function isExpanded(deckId: string): boolean {
  return props.expandedDeckIds.includes(deckId);
}

function deckLabel(item: DeckSummary): string {
  return item.deck.name.trim() || labels.value.unnamedDeck;
}

function deckLevelTitle(item: DeckSummary): string {
  const { level, currentLevelXP, needXP, isMax } = item.deckLevel;
  const head = t('common.level', { level });
  return isMax
    ? `${head} · ${t('deck.deck.maxLevel')}`
    : `${head} · ${t('deck.deck.xpProgress', {
        current: currentLevelXP,
        need: needXP,
      })}`;
}

function selectDeck(deckId: string): void {
  if (suppressClick()) return;
  emit('select', deckId);
}

function toggleDeck(deckId: string): void {
  if (suppressClick()) return;
  emit('toggleDeck', deckId);
}
</script>

<template>
  <div ref="listRef" class="deck-list">
    <div
      v-for="item in decks"
      :key="item.deck.id"
      class="deck-block"
      :class="{ 'is-dragging': item.deck.id === draggingId }"
      :style="rowStyle(item.deck.id)"
      @contextmenu.prevent="emit('deckMenu', item.deck.id, $event)"
    >
      <div
        class="deck-head"
        :class="{ 'is-active': item.deck.id === selectedDeckId }"
      >
        <button
          type="button"
          class="deck-toggle"
          :aria-expanded="isExpanded(item.deck.id)"
          :aria-controls="`deck-chapters-${item.deck.id}`"
          :aria-label="
            isExpanded(item.deck.id)
              ? t('deck.deck.collapse', { name: deckLabel(item) })
              : t('deck.deck.expand', { name: deckLabel(item) })
          "
          :title="
            isExpanded(item.deck.id)
              ? t('deck.deck.collapse', { name: deckLabel(item) })
              : t('deck.deck.expand', { name: deckLabel(item) })
          "
          @click.stop="toggleDeck(item.deck.id)"
        >
          <PixelIcon
            class="deck-chevron"
            :name="isExpanded(item.deck.id) ? 'chevron-down' : 'chevron-right'"
            :size="14"
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          class="deck-select"
          :aria-current="item.deck.id === selectedDeckId ? 'true' : undefined"
          :title="t('deck.deck.dragHint', { name: deckLabel(item) })"
          @click="selectDeck(item.deck.id)"
          @pointerdown="onPointerDown(item.deck.id, $event)"
        >
          <span
            v-if="showXp"
            class="deck-level"
            :title="deckLevelTitle(item)"
            >{{ t('common.level', { level: item.deckLevel.level }) }}</span
          >
          <span class="deck-name">{{ deckLabel(item) }}</span>
          <span v-if="item.dueCount" class="due-badge">{{
            item.dueCount
          }}</span>
        </button>
      </div>

      <div
        v-show="isExpanded(item.deck.id)"
        :id="`deck-chapters-${item.deck.id}`"
      >
        <DeckChapterList
          :deck-id="item.deck.id"
          :chapters="item.chapters"
          :active-chapter-id="activeChapterId"
          @select="emit('selectChapter', item.deck.id, $event)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.deck-list {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.deck-block + .deck-block {
  margin-top: 2px;
}

.deck-block.is-dragging {
  position: relative;
  z-index: 20;
  background-color: var(--ld-surface);
  border-radius: var(--ld-radius);
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

.deck-head {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
  padding: 1px 2px 1px 0;
  border: var(--ld-stroke-w) solid transparent;
  border-radius: var(--ld-radius);
}

.deck-head:hover {
  background-color: var(--ld-hover);
}

.deck-head.is-active,
.deck-head.is-active:hover {
  background-color: color-mix(
    in srgb,
    var(--ld-accent-soft) 34%,
    var(--ld-surface)
  );
  border-color: var(--ld-accent);
  color: var(--ld-ink);
}

.deck-toggle {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 30px;
  padding: 0;
  background: transparent;
  border: 0;
  color: var(--ld-muted);
  cursor: pointer;
}

.deck-head.is-active .deck-toggle {
  color: var(--ld-accent-deep);
}

.deck-chevron {
  background-color: currentColor;
}

.deck-select {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 30px;
  padding: 2px 6px 2px 0;
  background: transparent;
  border: 0;
  font: inherit;
  color: var(--ld-ink);
  text-align: left;
  cursor: grab;
}

.deck-level {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 16px;
  padding: 0 4px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0;
  line-height: 1;
  color: var(--ld-text-soft);
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.deck-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.due-badge {
  flex-shrink: 0;
  min-width: 18px;
  padding: 0 5px;
  font-size: var(--ld-fs-micro);
  text-align: center;
  color: var(--ld-on-danger);
  background-color: var(--ld-danger);
  border-radius: 999px;
}
</style>
