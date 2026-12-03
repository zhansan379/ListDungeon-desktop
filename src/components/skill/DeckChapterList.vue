<script setup lang="ts">
import { computed, ref } from 'vue';
import { useDragReorder } from '@/composables/useDragReorder';
import type { DeckRow } from '@/data/rows';

const props = defineProps<{
  chapters: DeckRow[];
  activeChapterId: string;
}>();

const emit = defineEmits<{
  select: [chapterId: string];
  reorder: [orderedIds: string[]];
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
  rowSelector: '.deck-chapter',
  ids: () => props.chapters.map((chapter) => chapter.id),
  commit: (orderedIds) => emit('reorder', orderedIds),
  ignoreSelector: '.ld-no-drag',
});

const displayChapters = computed(() => {
  const order = dragOrder.value;
  if (!order) return props.chapters;
  const byId = new Map(props.chapters.map((chapter) => [chapter.id, chapter]));
  return order
    .map((id) => byId.get(id))
    .filter((chapter): chapter is DeckRow => Boolean(chapter));
});

function onSelect(chapterId: string): void {
  if (suppressClick()) return;
  emit('select', chapterId);
}
</script>

<template>
  <div ref="listRef" class="deck-chapters">
    <button
      v-for="chapter in displayChapters"
      :key="chapter.id"
      type="button"
      class="deck-chapter"
      :class="{
        'is-active': chapter.id === activeChapterId,
        'is-dragging': chapter.id === draggingId,
      }"
      :style="rowStyle(chapter.id)"
      :title="`${chapter.name}（拖动可调整章节顺序）`"
      @click="onSelect(chapter.id)"
      @pointerdown="onPointerDown(chapter.id, $event)"
    >
      {{ chapter.name }}
    </button>
    <div v-if="chapters.length === 0" class="deck-chapters-empty">暂无章节</div>
  </div>
</template>

<style scoped>
.deck-chapters {
  margin: 0 0 4px 12px;
  padding-left: 8px;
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
  background-color: var(--ld-accent-soft);
  color: var(--ld-ink);
}

.deck-chapter.is-active {
  font-weight: 700;
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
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
