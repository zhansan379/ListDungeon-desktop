<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import DeckGroupList from './DeckGroupList.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import { useSkillStore } from '@/stores/skill';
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
}>();

const skill = useSkillStore();

const deckQuery = ref('');
const searching = computed(() => deckQuery.value.trim() !== '');

const filteredDecks = computed(() => {
  const keyword = deckQuery.value.trim().toLowerCase();
  if (!keyword) return props.decks;
  return props.decks.filter((item) =>
    item.deck.name.toLowerCase().includes(keyword),
  );
});

/** 分组顺序跟随后端，未分组的技能系永远排在最后。 */
const buckets = computed(() => {
  const grouped = props.groups
    .map((group) => ({
      key: group.id,
      group,
      decks: filteredDecks.value.filter(
        (item) => item.deck.group_id === group.id,
      ),
    }))
    .filter((bucket) => !searching.value || bucket.decks.length > 0);
  const ungrouped = filteredDecks.value.filter((item) => !item.deck.group_id);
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
const deckDragSourceKey = ref('');
const deckHoverKey = ref('');

function onDeckDragHover(sourceKey: string, targetKey: string): void {
  deckDragSourceKey.value = sourceKey;
  deckHoverKey.value = targetKey;
}

const {
  draggingId: draggingGroupId,
  rowStyle: groupRowStyle,
  onPointerDown: onGroupPointerDown,
} = useDragReorder({
  root: () => scrollRef.value,
  rowSelector: '.group-block.is-sortable',
  ids: () => (searching.value ? [] : props.groups.map((group) => group.id)),
  commit: async (orderedIds) => {
    await skill.reorderGroupItems(orderedIds);
  },
  gap: 12,
  ignoreSelector: '.deck-menu-btn',
  virtual: true,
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

    <div class="deck-search-row">
      <input
        v-model="deckQuery"
        class="text-input deck-search"
        type="search"
        placeholder="搜索技能系"
        aria-label="搜索技能系"
        autocomplete="off"
        spellcheck="false"
      />
      <button
        v-if="searching"
        type="button"
        class="deck-search-clear"
        aria-label="清除搜索"
        title="清除搜索"
        @click="deckQuery = ''"
      >
        <PixelIcon name="close" :size="14" aria-hidden="true" />
      </button>
    </div>

    <div ref="scrollRef" class="deck-scroll">
      <section
        v-for="bucket in buckets"
        :key="bucket.key"
        class="group-block"
        :class="{
          'is-sortable': Boolean(bucket.group) && !searching,
          'is-dragging': bucket.group?.id === draggingGroupId,
          'is-drop-target':
            deckHoverKey === bucket.key && deckHoverKey !== deckDragSourceKey,
        }"
        :data-group-key="bucket.key"
        :data-group-id="bucket.group?.id ?? ''"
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
            bucket.group && !searching
              ? onGroupPointerDown(bucket.key, $event)
              : undefined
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
          :group-key="bucket.key"
          :group-id="bucket.group?.id ?? null"
          :decks="bucket.decks"
          :selected-deck-id="selectedDeckId"
          :expanded-deck-ids="expandedDeckIds"
          :active-chapter-id="activeChapterId"
          :reorder-enabled="!searching"
          @select="emit('select', $event)"
          @select-chapter="
            (deckId, chapterId) => emit('selectChapter', deckId, chapterId)
          "
          @deck-menu="(deckId, event) => emit('deckMenu', deckId, event)"
          @toggle-deck="toggleDeck"
          @drag-hover="onDeckDragHover"
        />
      </section>

      <div v-if="decks.length === 0" class="empty">
        <div class="empty-title">还没有技能系</div>
        <div>新建一个，或从内置题库导入。</div>
      </div>
      <div v-else-if="searching && filteredDecks.length === 0" class="empty">
        没有匹配的技能系。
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

.deck-search-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px 0;
}

.deck-search {
  flex: 1;
  min-width: 0;
  height: 28px;
  font-size: var(--ld-fs-caption);
}

.deck-search-clear {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: transparent;
  border: 0;
  color: var(--ld-muted);
  cursor: pointer;
}

.deck-search-clear :deep(.pxi) {
  background-color: currentColor;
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
  background-color: var(--ld-surface);
  border-radius: var(--ld-radius);
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

.group-block.is-drop-target {
  outline: 2px dashed var(--ld-accent);
  outline-offset: 2px;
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
  background-color: var(--ld-panel);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  color: var(--ld-muted);
  cursor: pointer;
}

.deck-menu-btn:hover,
.deck-menu-btn:focus-visible {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
  border-color: var(--ld-accent);
}

@media (max-width: 1180px) {
  .pane-head {
    padding: 18px 12px 6px;
  }
}
</style>
