<script setup lang="ts">
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import type { CardWithState } from '@/data/services/skillService';
import type { DeckRow } from '@/data/rows';
import type { LevelInfo } from '@/domain/types';
import type { CardFilterKey } from '@/utils/cardFilter';
import { dueLabelOf } from '@/utils/cardFormat';

defineProps<{
  deck: DeckRow | null;
  deckLevel: LevelInfo | null;
  deckXp: number;
  cardCount: number;
  items: CardWithState[];
  chapters: DeckRow[];
  selectedCardId: string;
  query: string;
  filter: CardFilterKey;
  chapterFilter: string;
}>();

const emit = defineEmits<{
  'update:query': [value: string];
  'update:filter': [value: CardFilterKey];
  'update:chapterFilter': [value: string];
  select: [item: CardWithState];
  create: [];
  openPool: [];
  startReview: [];
  addChapter: [];
  renameChapter: [];
  removeChapter: [];
}>();

const filterOptions: Array<{ key: CardFilterKey; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'new', label: '新卡' },
  { key: 'due', label: '到期' },
  { key: 'weak', label: '薄弱' },
  { key: 'mastered', label: '掌握' },
  { key: 'favorite', label: '收藏' },
];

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
      </div>

      <div class="chapter-row">
        <button
          type="button"
          class="chapter-chip"
          :class="{ 'is-active': chapterFilter === 'all' }"
          @click="emit('update:chapterFilter', 'all')"
        >
          全部章节
        </button>
        <button
          v-for="chapter in chapters"
          :key="chapter.id"
          type="button"
          class="chapter-chip"
          :class="{ 'is-active': chapterFilter === chapter.id }"
          @click="emit('update:chapterFilter', chapter.id)"
        >
          {{ chapter.name }}
        </button>
        <button type="button" class="mini-btn" @click="emit('addChapter')">
          <PixelIcon name="plus" :size="12" aria-hidden="true" />
          章节
        </button>
        <template v-if="chapterFilter !== 'all'">
          <button type="button" class="mini-btn" @click="emit('renameChapter')">
            重命名
          </button>
          <button type="button" class="mini-btn" @click="emit('removeChapter')">
            删除
          </button>
        </template>
      </div>

      <div class="card-scroll">
        <button
          v-for="item in items"
          :key="item.card.id"
          type="button"
          class="card-item"
          :class="{ 'is-active': item.card.id === selectedCardId }"
          @click="emit('select', item)"
        >
          <span class="card-item-front">{{ item.card.front }}</span>
          <span class="card-item-meta">
            <span
              class="chip"
              :class="{
                'is-accent': item.state.review_count === 0,
                'is-danger': isOverdue(item),
              }"
            >
              {{ dueLabelOf(item.state) }}
            </span>
            <span v-if="item.state.in_study_pool !== 1" class="chip"
              >未学习</span
            >
            <PixelIcon
              v-if="item.card.is_favorite === 1"
              class="star"
              name="star"
              :size="12"
              aria-hidden="true"
            />
          </span>
        </button>
        <div v-if="items.length === 0" class="empty">没有符合条件的卡片。</div>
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
  flex: 0 0 340px;
  width: 340px;
  min-height: 0;
  border-right: var(--ld-stroke-w) solid var(--ld-stroke);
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
  gap: 8px;
  padding: 4px 14px;
}

.search-input {
  flex: 1;
  height: 30px;
  min-width: 0;
  font-size: var(--ld-fs-caption);
}

.filter-row,
.chapter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 6px 14px 2px;
}

.filter-chip,
.chapter-chip {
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

.filter-chip.is-active,
.chapter-chip.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-stroke);
  color: var(--ld-on-accent);
}

.chapter-chip {
  border-radius: var(--ld-radius);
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

.card-item-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 4px;
}

.star {
  background-color: var(--ld-warn);
}

@media (max-width: 1180px) {
  .card-pane {
    flex-basis: 292px;
    width: 292px;
  }
}
</style>
