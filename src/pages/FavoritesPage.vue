<script setup lang="ts">
import { useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import FavoritesPane from '@/components/skill/FavoritesPane.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import type { FavoriteCard } from '@/data/services/favoriteService';

const router = useRouter();
const { t } = useI18n();
const { labels } = useUiMode();

function openCard(item: FavoriteCard): void {
  void router.push({
    path: '/skills',
    query: { deckId: item.card.deck_id, cardId: item.card.id },
  });
}

function backToSkills(): void {
  void router.push('/skills');
}
</script>

<template>
  <div class="favorites-page">
    <header class="page-header">
      <div class="page-header-main">
        <div class="page-sub">
          {{ t('skill.favorites.pageSubtitle', { deck: labels.deck }) }}
        </div>
      </div>
      <div class="page-header-actions">
        <PixelButton variant="ghost" @click="backToSkills">
          {{ t('skill.backToLibrary', { library: labels.deckLibrary }) }}
        </PixelButton>
      </div>
    </header>

    <FavoritesPane @select="openCard" @browse="backToSkills" />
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
