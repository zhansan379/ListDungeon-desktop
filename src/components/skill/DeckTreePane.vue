<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import DeckGroupList from './DeckGroupList.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { useSkillStore } from '@/stores/skill';
import type { DeckSummary } from '@/data/services/skillService';
import type { DeckGroupRow } from '@/data/rows';

const props = defineProps<{
  decks: DeckSummary[];
  groups: DeckGroupRow[];
  selectedDeckId: string;
  activeChapterId: string;
  activePane: 'deck' | 'favorites' | 'builtin';
}>();

const emit = defineEmits<{
  select: [deckId: string];
  selectChapter: [deckId: string, chapterId: string];
  deckMenu: [deckId: string, event: MouseEvent];
  groupMenu: [groupId: string, event: MouseEvent];
  newGroup: [];
  newDeck: [];
  paneChange: [pane: 'favorites' | 'builtin'];
}>();

const skill = useSkillStore();
const { t } = useI18n();
const { labels } = useUiMode();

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
  ids: () => props.groups.map((group) => group.id),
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
    <div class="pane-new">
      <PixelButton variant="ghost" size="sm" block @click="emit('newDeck')">
        <PixelIcon name="plus" :size="14" aria-hidden="true" />
        {{ labels.newDeck }}
      </PixelButton>
    </div>

    <nav class="pane-nav">
      <button
        type="button"
        class="pane-link"
        :class="{ 'is-active': activePane === 'favorites' }"
        :aria-current="activePane === 'favorites' ? 'true' : undefined"
        @click="emit('paneChange', 'favorites')"
      >
        <PixelIcon name="star" :size="13" aria-hidden="true" />
        {{ t('skill.favorites.title') }}
      </button>
      <button
        type="button"
        class="pane-link"
        :class="{ 'is-active': activePane === 'builtin' }"
        :aria-current="activePane === 'builtin' ? 'true' : undefined"
        @click="emit('paneChange', 'builtin')"
      >
        <PixelIcon name="cards" :size="13" aria-hidden="true" />
        {{ t('skill.index.builtinLibrary') }}
      </button>
    </nav>

    <div class="pane-head">
      <span class="pane-title">{{ labels.deck }}</span>
      <button type="button" class="mini-btn" @click="emit('newGroup')">
        <PixelIcon name="plus" :size="12" aria-hidden="true" />
        {{ t('skill.groups.entity') }}
      </button>
    </div>

    <div ref="scrollRef" class="deck-scroll">
      <section
        v-for="bucket in buckets"
        :key="bucket.key"
        class="group-block"
        :class="{
          'is-sortable': Boolean(bucket.group),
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
              ? t('skill.groups.dragHint', { name: bucket.group.name })
              : undefined
          "
          @pointerdown="
            bucket.group ? onGroupPointerDown(bucket.key, $event) : undefined
          "
        >
          <span class="group-name">{{
            bucket.group?.name ?? t('common.ungrouped')
          }}</span>
          <button
            v-if="bucket.group"
            type="button"
            class="deck-menu-btn"
            :aria-label="
              t('skill.groups.menuLabel', { name: bucket.group.name })
            "
            :title="t('skill.groups.menuLabel', { name: bucket.group.name })"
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
          :reorder-enabled="true"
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
        <div class="empty-title">{{ labels.noDecks }}</div>
        <div>{{ t('skill.emptyDecksHint') }}</div>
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

/* 顶部操作区：低调的次级按钮，避免和列表标题抢视觉。 */
.pane-new {
  flex: none;
  padding: var(--ld-space-12) var(--ld-space-10) 6px;
}

.pane-new :deep(.pixel-btn) {
  width: 100%;
  min-height: 30px;
  padding: 0 var(--ld-space-10);
  font-size: var(--ld-fs-caption);
  letter-spacing: 0;
  color: var(--ld-accent-deep);
}

.pane-nav {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 1px;
  padding: 0 var(--ld-space-8) 7px;
  border-bottom: var(--ld-stroke-w) solid var(--ld-stroke);
}

.pane-link {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
  width: 100%;
  height: 32px;
  padding: 0 6px;
  background: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  font-family: inherit;
  font-size: var(--ld-fs-caption);
  font-weight: 600;
  letter-spacing: 0;
  color: var(--ld-text-soft);
  text-align: left;
  cursor: pointer;
}

.pane-link :deep(.pxi) {
  background-color: currentColor;
}

.pane-link:hover,
.pane-link:focus-visible {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
}

.pane-link.is-active {
  color: var(--ld-accent-deep);
  background-color: color-mix(
    in srgb,
    var(--ld-accent-soft) 34%,
    var(--ld-surface)
  );
}

.pane-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8);
  padding: var(--ld-space-10) var(--ld-space-10) var(--ld-space-8)
    var(--ld-space-12);
  border-bottom: var(--ld-stroke-w) solid var(--ld-stroke);
}

.pane-title {
  font-size: var(--ld-fs-body);
  font-weight: 700;
  letter-spacing: 0.5px;
  color: var(--ld-ink);
}

.mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-height: 22px;
  padding: 1px 7px;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
  font-size: var(--ld-fs-micro);
  letter-spacing: 0;
  color: var(--ld-muted);
  cursor: pointer;
}

.mini-btn :deep(.pxi) {
  background-color: currentColor;
}

.mini-btn:hover,
.mini-btn:focus-visible {
  color: var(--ld-accent-deep);
  background-color: var(--ld-hover);
  border-color: var(--ld-accent);
}

.deck-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px var(--ld-space-8) var(--ld-space-24);
}

.group-block + .group-block {
  margin-top: var(--ld-space-10);
  padding-top: var(--ld-space-8);
  border-top: 1px dashed var(--ld-line);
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
  padding: 3px 2px 3px 6px;
}

.group-name {
  font-size: var(--ld-fs-micro);
  font-weight: 700;
  letter-spacing: 0.8px;
  color: var(--ld-text-soft);
}

.mini-btn :deep(.pxi),
.deck-menu-btn :deep(.pxi) {
  background-color: currentColor;
}

.deck-menu-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  background-color: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  color: var(--ld-muted);
  cursor: pointer;
}

.deck-menu-btn:hover,
.deck-menu-btn:focus-visible {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
  border-color: var(--ld-line);
}
</style>
