<script setup lang="ts">
import { computed } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import type { DeckSummary } from '@/data/services/skillService';
import type { DeckGroupRow } from '@/data/rows';

const props = defineProps<{
  decks: DeckSummary[];
  groups: DeckGroupRow[];
  selectedDeckId: string;
}>();

const emit = defineEmits<{
  select: [deckId: string];
  deckMenu: [deckId: string, event: MouseEvent];
  groupMenu: [groupId: string, event: MouseEvent];
  newGroup: [];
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

function openGroupMenu(groupId: string, event: MouseEvent): void {
  event.stopPropagation();
  emit('groupMenu', groupId, event);
}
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

    <div class="deck-scroll">
      <div v-for="bucket in buckets" :key="bucket.key" class="group-block">
        <div class="group-head">
          <span class="group-name">{{ bucket.group?.name ?? '未分组' }}</span>
          <button
            v-if="bucket.group"
            type="button"
            class="deck-menu-btn"
            @click="openGroupMenu(bucket.group.id, $event)"
          >
            <PixelIcon name="more" :size="16" aria-hidden="true" />
          </button>
        </div>
        <button
          v-for="item in bucket.decks"
          :key="item.deck.id"
          type="button"
          class="deck-item"
          :class="{ 'is-active': item.deck.id === selectedDeckId }"
          @click="emit('select', item.deck.id)"
          @contextmenu.prevent="emit('deckMenu', item.deck.id, $event)"
        >
          <span class="deck-item-main">
            <span class="deck-name">{{ item.deck.name }}</span>
            <span class="deck-meta">
              {{ item.cardCount }} 张 · Lv.{{ item.deckLevel.level }}
            </span>
          </span>
          <span v-if="item.dueCount" class="due-badge">{{
            item.dueCount
          }}</span>
        </button>
      </div>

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
  flex: 0 0 208px;
  width: 208px;
  min-height: 0;
  border-right: var(--ld-stroke-w) solid var(--ld-stroke);
}

.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px 6px;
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

.deck-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 8px;
  background: transparent;
  border: var(--ld-stroke-w) solid transparent;
  border-radius: var(--ld-radius);
  text-align: left;
  cursor: pointer;
}

.deck-item:hover {
  background-color: var(--ld-accent-soft);
}

.deck-item.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-stroke);
  color: var(--ld-on-accent);
}

.deck-item-main {
  flex: 1;
  min-width: 0;
}

.deck-name {
  display: block;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.deck-meta {
  display: block;
  margin-top: 1px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.deck-item.is-active .deck-meta {
  color: var(--ld-on-accent);
  opacity: 0.8;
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

@media (max-width: 1180px) {
  .deck-pane {
    flex-basis: 170px;
    width: 170px;
  }
}
</style>
