<script setup lang="ts">
import { useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import FavoritesPane from '@/components/deck/FavoritesPane.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import type { FavoriteCard } from '@/data/services/favoriteService';

const router = useRouter();
const { t } = useI18n();
const { labels } = useUiMode();

function openCard(item: FavoriteCard): void {
  void router.push({
    path: '/decks',
    query: { deckId: item.card.deck_id, cardId: item.card.id },
  });
}

function backToDecks(): void {
  void router.push('/decks');
}
</script>

<template>
  <div class="favorites-page">
    <header class="page-header">
      <div class="page-header-main">
        <div class="page-sub">
          {{ t('deck.favorites.pageSubtitle', { deck: labels.deck }) }}
        </div>
      </div>
      <div class="page-header-actions">
        <PixelButton variant="ghost" @click="backToDecks">
          {{ t('deck.backToLibrary', { library: labels.deckLibrary }) }}
        </PixelButton>
      </div>
    </header>

    <FavoritesPane @select="openCard" @browse="backToDecks" />
  </div>
</template>

<style scoped>
.favorites-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
</style>
