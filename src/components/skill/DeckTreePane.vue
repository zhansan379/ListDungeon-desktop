<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import DeckGroupList from './DeckGroupList.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import type { DeckSummary } from '@/data/services/skillService';
import type { DeckGroupRow } from '@/data/rows';

const props = defineProps<{
  decks: DeckSummary[];
  groups: DeckGroupRow[];
  selectedDeckId: string;
  activeChapterId: string;
}>();

const emit = defineEmits<{
  select: [deckId: string];
  selectChapter: [deckId: string, chapterId: string];
  deckMenu: [deckId: string, event: MouseEvent];
  groupMenu: [groupId: string, event: MouseEvent];
  newGroup: [];
  reorderGroups: [orderedIds: string[]];
  reorderDecks: [orderedIds: string[]];
  reorderChapters: [deckId: string, orderedIds: string[]];
}>();

/** 分组顺序跟随后端，未分组的技能系永远排在最后。 */
const buckets = computed(() => {
  const grouped = props.groups.map((group) => ({
    key: group.id,
    group,
    decks: props.decks.filter((item) => item.deck.group_id === group.id),
  }));
  const ungrouped = props.decks.filter((item) => !item.deck.group_id);
  return ungrouped.length
    ? [...grouped, { key: '__ungrouped', group: null, decks: ungrouped }]
    : grouped;
});

/** 技能系折叠状态：默认只展开当前选中的技能系。 */
const expandedDecks = ref<Set<string>>(new Set());
const expandedDeckIds = computed(() => [...expandedDecks.value]);

watch(
  () => props.selectedDeckId,
  (deckId) => {
    if (!deckId) return;
    // 选中新的技能系时只保留它的章节展开，避免左栏无限变长。
    expandedDecks.value = new Set([deckId]);
  },
  { immediate: true },
);

function toggleDeck(deckId: string): void {
  const next = new Set(expandedDecks.value);
  if (next.has(deckId)) next.delete(deckId);
  else next.add(deckId);
  expandedDecks.value = next;
}

function openGroupMenu(groupId: string, event: MouseEvent): void {
  event.stopPropagation();
  emit('groupMenu', groupId, event);
}

const scrollRef = ref<HTMLElement | null>(null);

const {
  order: groupDragOrder,
  draggingId: draggingGroupId,
  rowStyle: groupRowStyle,
  onPointerDown: onGroupPointerDown,
} = useDragReorder({
  root: () => scrollRef.value,
  rowSelector: '.group-block.is-sortable',
  ids: () => props.groups.map((group) => group.id),
  commit: (orderedIds) => emit('reorderGroups', orderedIds),
  gap: 12,
  ignoreSelector: '.deck-menu-btn',
});

const displayBuckets = computed(() => {
  const order = groupDragOrder.value;
  if (!order) return buckets.value;
  const byKey = new Map(buckets.value.map((bucket) => [bucket.key, bucket]));
  const ordered = order
    .map((id) => byKey.get(id))
    .filter((bucket): bucket is (typeof buckets.value)[number] =>
      Boolean(bucket),
    );
  const ungrouped = buckets.value.find((bucket) => !bucket.group);
  return ungrouped ? [...ordered, ungrouped] : ordered;
});
</script>

<template>
  <section class="deck-pane">
    <div class="pane-head">
      <span class="pane-title">技能系</span>
      <button type="button" class="mini-btn" @click="emit('newGroup')">
        <PixelIcon name="plus" :size="12" aria-hidden="true" />
        分组
      </button>
    </div>

    <div ref="scrollRef" class="deck-scroll">
      <section
        v-for="bucket in displayBuckets"
        :key="bucket.key"
        class="group-block"
        :class="{
          'is-sortable': Boolean(bucket.group),
          'is-dragging': bucket.group?.id === draggingGroupId,
        }"
        :style="bucket.group ? groupRowStyle(bucket.key) : undefined"
      >
        <div
          class="group-head"
          :title="
            bucket.group
              ? `${bucket.group.name}（拖动可调整分组顺序）`
              : undefined
          "
          @pointerdown="
            bucket.group ? onGroupPointerDown(bucket.key, $event) : undefined
          "
        >
          <span class="group-name">{{ bucket.group?.name ?? '未分组' }}</span>
          <button
            v-if="bucket.group"
            type="button"
            class="deck-menu-btn"
            :aria-label="`分组菜单：${bucket.group.name}`"
            :title="`分组菜单：${bucket.group.name}`"
            @click="openGroupMenu(bucket.group.id, $event)"
          >
            <PixelIcon name="more" :size="16" aria-hidden="true" />
          </button>
        </div>

        <DeckGroupList
          :decks="bucket.decks"
          :selected-deck-id="selectedDeckId"
          :expanded-deck-ids="expandedDeckIds"
          :active-chapter-id="activeChapterId"
          @select="emit('select', $event)"
          @select-chapter="
            (deckId, chapterId) => emit('selectChapter', deckId, chapterId)
          "
          @deck-menu="(deckId, event) => emit('deckMenu', deckId, event)"
          @toggle-deck="toggleDeck"
          @reorder-decks="emit('reorderDecks', $event)"
          @reorder-chapters="
            (deckId, orderedIds) => emit('reorderChapters', deckId, orderedIds)
          "
        />
      </section>

      <div v-if="decks.length === 0" class="empty">
        <div class="empty-title">还没有技能系</div>
        <div>新建一个，或从内置题库导入。</div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.deck-pane {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
}

/* 与页面头同一条基线：二级菜单从窗口顶部开始，不做页面内嵌面板。 */
.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22px 14px 6px;
}

.pane-title {
  font-size: var(--ld-fs-micro);
  font-weight: 700;
  letter-spacing: 1.5px;
  color: var(--ld-muted);
}

.mini-btn {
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

.mini-btn:hover {
  text-decoration: underline;
}

.deck-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 10px 24px;
}

.group-block + .group-block {
  margin-top: 12px;
}

.group-block.is-sortable .group-head {
  cursor: grab;
}

.group-block.is-dragging {
  position: relative;
  z-index: 20;
  padding: 0 4px 4px;
  background-color: var(--ld-surface);
  border-radius: var(--ld-radius);
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

.group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px;
}

.group-name {
  font-size: var(--ld-fs-micro);
  font-weight: 700;
  letter-spacing: 1px;
  color: var(--ld-muted);
}

.mini-btn :deep(.pxi),
.deck-menu-btn :deep(.pxi) {
  background-color: currentColor;
}

.deck-menu-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: transparent;
  border: none;
  font-size: var(--ld-fs-caption);
  color: var(--ld-faint);
  cursor: pointer;
  opacity: 0;
}

.group-head:hover .deck-menu-btn,
.group-head:focus-within .deck-menu-btn {
  opacity: 1;
}

@media (max-width: 1180px) {
  .pane-head {
    padding: 18px 12px 6px;
  }
}
</style>
