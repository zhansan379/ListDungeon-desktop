<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import { useFavoriteStore } from '@/stores/favorite';
import type { FavoriteCard } from '@/data/services/favoriteService';
import { dueLabelOf } from '@/utils/cardFormat';
import { plainFlashcardText } from '@/utils/flashcardMarkdown';

const router = useRouter();
const favorite = useFavoriteStore();
const { items, loading, busy, error } = storeToRefs(favorite);

const listRef = ref<HTMLElement | null>(null);

const {
  order: dragOrder,
  draggingId,
  rowStyle,
  suppressClick,
  onPointerDown,
} = useDragReorder({
  root: () => listRef.value,
  rowSelector: '.favorite-row',
  ids: () => items.value.map((item) => item.card.id),
  commit: (orderedIds) => favorite.reorder(orderedIds),
  gap: 0,
  ignoreSelector: '.favorite-remove',
});

const displayItems = computed(() => {
  const order = dragOrder.value;
  if (!order) return items.value;
  const byId = new Map(items.value.map((item) => [item.card.id, item]));
  return order
    .map((id) => byId.get(id))
    .filter((item): item is FavoriteCard => Boolean(item));
});

function openCard(item: FavoriteCard): void {
  if (suppressClick()) return;
  void router.push({
    path: '/skills',
    query: { deckId: item.card.deck_id, cardId: item.card.id },
  });
}

function removeCard(cardId: string): void {
  void favorite.remove(cardId);
}

function backToSkills(): void {
  void router.push('/skills');
}

onMounted(() => {
  void favorite.load();
});
</script>

<template>
  <div class="favorites-page">
    <header class="page-header">
      <div class="page-header-main">
        <div class="page-eyebrow">FAVORITES</div>
        <h1 class="page-title">收藏</h1>
        <div class="page-sub">跨技能系集中查看，拖动可调整收藏顺序。</div>
      </div>
      <div class="page-header-actions">
        <PixelButton variant="ghost" @click="backToSkills">
          返回技能书
        </PixelButton>
      </div>
    </header>

    <div ref="listRef" class="favorite-scroll page-scroll">
      <div v-if="loading && items.length === 0" class="empty">
        正在加载收藏…
      </div>

      <div v-else-if="error" class="favorite-error" role="alert">
        <span>{{ error }}</span>
        <PixelButton variant="ghost" @click="favorite.load()">
          重试
        </PixelButton>
      </div>

      <template v-else>
        <div
          v-for="item in displayItems"
          :key="item.card.id"
          class="favorite-row"
          :class="{ 'is-dragging': item.card.id === draggingId }"
          :style="rowStyle(item.card.id)"
          @pointerdown="onPointerDown(item.card.id, $event)"
        >
          <span class="favorite-mark" aria-hidden="true">
            <PixelIcon name="star" :size="16" tone="warn" />
          </span>

          <button
            type="button"
            class="favorite-main"
            :title="`打开「${plainFlashcardText(item.card.front)}」`"
            @click="openCard(item)"
          >
            <span class="favorite-deck">
              {{ item.deckName
              }}<template v-if="item.chapterName">
                / {{ item.chapterName }}</template
              >
            </span>
            <span class="favorite-front">{{
              plainFlashcardText(item.card.front)
            }}</span>
            <span class="favorite-back">{{
              plainFlashcardText(item.card.back)
            }}</span>
          </button>

          <div class="favorite-side">
            <span class="favorite-due">{{ dueLabelOf(item.state) }}</span>
            <span v-if="item.state.review_count > 0" class="favorite-level">
              复习 {{ item.state.review_count }} 次
            </span>
            <button
              type="button"
              class="favorite-remove"
              :disabled="busy"
              :aria-label="`取消收藏：${plainFlashcardText(item.card.front)}`"
              title="取消收藏"
              @click.stop="removeCard(item.card.id)"
            >
              <PixelIcon
                name="star"
                :size="16"
                tone="warn"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <div v-if="items.length === 0" class="favorite-empty">
          <span class="favorite-empty-mark" aria-hidden="true">
            <PixelIcon name="star" :size="28" tone="accent" />
          </span>
          <div class="favorite-empty-title">还没有收藏的卡片</div>
          <p class="favorite-empty-text">
            在技能书里点开任意卡片，点「收藏」就会出现在这里。
          </p>
          <PixelButton @click="backToSkills">去技能书看看</PixelButton>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.favorites-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

:global(body.is-reordering) {
  cursor: grabbing;
  user-select: none;
}

.favorite-scroll {
  flex: 1;
  min-height: 0;
  padding: 0 28px 40px;
}

.favorite-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 10px;
  border-bottom: 1px dashed var(--ld-line);
  cursor: grab;
}

.favorite-row:hover {
  background-color: var(--ld-accent-soft);
}

.favorite-row.is-dragging {
  position: relative;
  z-index: 20;
  background-color: var(--ld-surface);
  border-bottom-color: transparent;
  border-radius: var(--ld-radius);
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

.favorite-mark {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin-top: 2px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
}

.favorite-main {
  flex: 1;
  min-width: 0;
  padding: 0;
  background: transparent;
  border: 0;
  text-align: left;
  cursor: pointer;
}

.favorite-deck {
  display: block;
  font-size: var(--ld-fs-micro);
  color: var(--ld-accent-deep);
}

.favorite-front {
  display: block;
  margin-top: 3px;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 600;
  line-height: 1.5;
  color: var(--ld-ink);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.favorite-back {
  display: -webkit-box;
  margin-top: 3px;
  overflow: hidden;
  font-size: var(--ld-fs-caption);
  line-height: 1.5;
  color: var(--ld-muted);
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.favorite-side {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
}

.favorite-due {
  font-size: var(--ld-fs-micro);
  color: var(--ld-danger-text);
}

.favorite-level {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.favorite-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  margin-top: 2px;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.favorite-remove:disabled {
  opacity: 0.5;
  cursor: default;
}

.favorite-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 96px 28px;
  text-align: center;
}

.favorite-empty-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  background-color: var(--ld-accent-soft);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
}

.favorite-empty-title {
  font-size: var(--ld-fs-section);
  font-weight: 700;
  color: var(--ld-ink);
}

.favorite-empty-text {
  max-width: 320px;
  margin: 0;
  font-size: var(--ld-fs-caption);
  line-height: 1.7;
  color: var(--ld-muted);
}

.favorite-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 16px;
  padding: 10px 12px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-danger-deep);
  background-color: var(--ld-danger-soft);
  border: 1px solid var(--ld-danger);
}

@media (max-width: 1180px) {
  .favorite-scroll {
    padding-right: 18px;
    padding-left: 18px;
  }
}
</style>
