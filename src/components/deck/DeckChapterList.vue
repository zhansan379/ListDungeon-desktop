<script setup lang="ts">
import { ref } from 'vue';
import { useDragReorder } from '@/composables/useDragReorder';
import { useI18n } from '@/i18n';
import { useDeckStore } from '@/stores/deck';
import type { DeckRow } from '@/data/rows';

const props = defineProps<{
  deckId: string;
  chapters: DeckRow[];
  activeChapterId: string;
}>();

const emit = defineEmits<{
  select: [chapterId: string];
}>();

const deckStore = useDeckStore();
const { t } = useI18n();
const listRef = ref<HTMLElement | null>(null);

const { draggingId, rowStyle, suppressClick, onPointerDown } = useDragReorder({
  root: () => listRef.value,
  rowSelector: '.deck-chapter',
  ids: () => props.chapters.map((chapter) => chapter.id),
  commit: async (orderedIds) => {
    await deckStore.reorderChapterItems(props.deckId, orderedIds);
  },
  ignoreSelector: '.ld-no-drag',
  virtual: true,
  releaseAnimation: true,
  ghost: true,
});

function onSelect(chapterId: string): void {
  if (suppressClick()) return;
  emit('select', chapterId);
}
</script>

<template>
  <div ref="listRef" class="deck-chapters">
    <button
      v-for="chapter in chapters"
      :key="chapter.id"
      type="button"
      class="deck-chapter"
      :class="{
        'is-active': chapter.id === activeChapterId,
        'is-dragging': chapter.id === draggingId,
      }"
      :style="rowStyle(chapter.id)"
      :title="t('deck.chapters.dragHint', { name: chapter.name })"
      @click="onSelect(chapter.id)"
      @pointerdown="onPointerDown(chapter.id, $event)"
    >
      {{ chapter.name }}
    </button>
    <div v-if="chapters.length === 0" class="deck-chapters-empty">
      {{ t('deck.chapters.none') }}
    </div>
  </div>
</template>

<style scoped>
.deck-chapters {
  margin: 0 0 4px var(--ld-space-26);
  padding-left: var(--ld-space-8);
  border-left: 1px solid var(--ld-line);
}

.deck-chapter {
  display: block;
  width: 100%;
  padding: 4px 6px;
  overflow: hidden;
  background: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
  text-align: left;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: grab;
}

.deck-chapter:hover {
  background-color: var(--ld-hover);
  color: var(--ld-ink);
}

.deck-chapter.is-active {
  font-weight: 700;
  color: var(--ld-accent-deep);
  background-color: color-mix(
    in srgb,
    var(--ld-accent-soft) 34%,
    var(--ld-surface)
  );
}

.deck-chapter.is-dragging {
  position: relative;
  z-index: 20;
  background-color: var(--ld-surface);
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

.deck-chapters-empty {
  padding: 4px 6px 6px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-faint);
}
</style>
