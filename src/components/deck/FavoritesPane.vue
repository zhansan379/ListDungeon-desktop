<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useDragReorder } from '@/composables/useDragReorder';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { useFavoriteStore } from '@/stores/favorite';
import type { FavoriteCard } from '@/data/services/favoriteService';
import { dueLabelOf } from '@/utils/cardFormat';
import { plainFlashcardText } from '@/utils/flashcardMarkdown';

const props = defineProps<{
  /** 当前在右侧详情面板打开的卡片 id；用于高亮所在行。 */
  selectedId?: string;
}>();

const emit = defineEmits<{
  select: [item: FavoriteCard];
  edit: [item: FavoriteCard];
  browse: [];
}>();

const favorite = useFavoriteStore();
const { t } = useI18n();
const { labels } = useUiMode();
const { items, loading, busy, error } = storeToRefs(favorite);

const listRef = ref<HTMLElement | null>(null);

const { draggingId, rowStyle, suppressClick, onPointerDown } = useDragReorder({
  root: () => listRef.value,
  rowSelector: '.favorite-row',
  ids: () => items.value.map((item) => item.card.id),
  commit: (orderedIds) => favorite.reorder(orderedIds),
  gap: 0,
  ignoreSelector: '.favorite-remove',
  virtual: true,
});

function openCard(item: FavoriteCard): void {
  if (suppressClick()) return;
  emit('select', item);
}

function editCard(item: FavoriteCard): void {
  if (suppressClick()) return;
  emit('edit', item);
}

function removeCard(cardId: string): void {
  void favorite.remove(cardId);
}

onMounted(() => {
  void favorite.load();
});
</script>

<template>
  <div ref="listRef" class="favorites-pane">
    <div v-if="loading && items.length === 0" class="empty">
      {{ t('deck.favorites.loading') }}
    </div>

    <div v-else-if="error" class="favorite-error" role="alert">
      <span>{{ error }}</span>
      <PixelButton variant="ghost" @click="favorite.load()">{{
        t('common.retry')
      }}</PixelButton>
    </div>

    <template v-else>
      <div
        v-for="item in items"
        :key="item.card.id"
        class="favorite-row"
        :class="{
          'is-dragging': item.card.id === draggingId,
          'is-active': item.card.id === props.selectedId,
        }"
        :style="rowStyle(item.card.id)"
        @pointerdown="onPointerDown(item.card.id, $event)"
      >
        <span class="favorite-mark" aria-hidden="true">
          <PixelIcon name="star" :size="16" tone="warn" />
        </span>

        <button
          type="button"
          class="favorite-main"
          :title="
            t('deck.favorites.openTitle', {
              name: plainFlashcardText(item.card.front),
            })
          "
          :aria-current="item.card.id === props.selectedId ? 'true' : undefined"
          @click="openCard(item)"
          @dblclick.stop="editCard(item)"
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
            {{ t('deck.card.reviewTimes', { count: item.state.review_count }) }}
          </span>
          <button
            type="button"
            class="favorite-remove"
            :disabled="busy"
            :aria-label="
              t('deck.card.unfavoriteLabel', {
                name: plainFlashcardText(item.card.front),
              })
            "
            :title="t('deck.card.unfavorite')"
            @click.stop="removeCard(item.card.id)"
          >
            <PixelIcon name="star" :size="16" tone="warn" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div v-if="items.length === 0" class="favorite-empty">
        <span class="favorite-empty-mark" aria-hidden="true">
          <PixelIcon name="star" :size="28" tone="accent" />
        </span>
        <div class="favorite-empty-title">{{ t('deck.favorites.empty') }}</div>
        <p class="favorite-empty-text">
          {{
            t('deck.favorites.emptyHint', {
              library: labels.deckLibrary,
              favorite: t('deck.card.favorite'),
            })
          }}
        </p>
        <PixelButton @click="emit('browse')">{{
          t('deck.favorites.browse', { library: labels.deckLibrary })
        }}</PixelButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.favorites-pane {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: var(--ld-space-16) var(--ld-space-28) var(--ld-space-40);
}

:global(body.is-reordering) {
  cursor: grabbing;
  user-select: none;
}

.favorite-row {
  display: flex;
  align-items: flex-start;
  gap: var(--ld-space-12);
  padding: var(--ld-space-12) var(--ld-space-10);
  border-bottom: 1px dashed var(--ld-line);
  cursor: grab;
}

.favorite-row:hover {
  background-color: var(--ld-hover);
}

.favorite-row.is-active {
  background-color: color-mix(in srgb, var(--ld-accent) 8%, var(--ld-hover));
  box-shadow: inset 3px 0 0 var(--ld-accent);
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
  gap: var(--ld-space-10);
  padding: var(--ld-space-96) var(--ld-space-28);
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
  gap: var(--ld-space-12);
  margin-top: var(--ld-space-16);
  padding: var(--ld-space-10) var(--ld-space-12);
  font-size: var(--ld-fs-caption);
  color: var(--ld-danger-deep);
  background-color: var(--ld-danger-soft);
  border: 1px solid var(--ld-danger);
}

@media (max-width: 1180px) {
  .favorites-pane {
    padding-right: var(--ld-space-18);
    padding-left: var(--ld-space-18);
  }
}
</style>
