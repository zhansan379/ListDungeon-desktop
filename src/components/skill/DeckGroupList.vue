<script setup lang="ts">
import { computed, ref } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import DeckChapterList from './DeckChapterList.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import type { DeckSummary } from '@/data/services/skillService';

const props = defineProps<{
  decks: DeckSummary[];
  selectedDeckId: string;
  expandedDeckIds: string[];
  activeChapterId: string;
}>();

const emit = defineEmits<{
  select: [deckId: string];
  selectChapter: [deckId: string, chapterId: string];
  deckMenu: [deckId: string, event: MouseEvent];
  toggleDeck: [deckId: string];
  reorderDecks: [orderedIds: string[]];
  reorderChapters: [deckId: string, orderedIds: string[]];
}>();

const listRef = ref<HTMLElement | null>(null);

const {
  order: dragOrder,
  draggingId,
  rowStyle,
  suppressClick,
  onPointerDown,
} = useDragReorder({
  root: () => listRef.value,
  rowSelector: '.deck-block',
  ids: () => props.decks.map((item) => item.deck.id),
  commit: (orderedIds) => emit('reorderDecks', orderedIds),
  gap: 2,
  ignoreSelector: '.deck-toggle',
});

const displayDecks = computed(() => {
  const order = dragOrder.value;
  if (!order) return props.decks;
  const byId = new Map(props.decks.map((item) => [item.deck.id, item]));
  return order
    .map((id) => byId.get(id))
    .filter((item): item is DeckSummary => Boolean(item));
});

function isExpanded(deckId: string): boolean {
  return props.expandedDeckIds.includes(deckId);
}

function deckLabel(item: DeckSummary): string {
  return item.deck.name.trim() || '未命名技能系';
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
      v-for="item in displayDecks"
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
              ? `收起 ${deckLabel(item)}`
              : `展开 ${deckLabel(item)}`
          "
          :title="
            isExpanded(item.deck.id)
              ? `收起 ${deckLabel(item)}`
              : `展开 ${deckLabel(item)}`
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
          :title="`${deckLabel(item)}（拖动可调整顺序，右键更多操作）`"
          @click="selectDeck(item.deck.id)"
          @pointerdown="onPointerDown(item.deck.id, $event)"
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
          :chapters="item.chapters"
          :active-chapter-id="activeChapterId"
          @select="emit('selectChapter', item.deck.id, $event)"
          @reorder="emit('reorderChapters', item.deck.id, $event)"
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
  background-color: var(--ld-accent-soft);
}

.deck-head.is-active,
.deck-head.is-active:hover {
  background-color: var(--ld-accent-soft);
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
