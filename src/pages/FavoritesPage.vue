<script setup lang="ts">
import { useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import FavoritesPane from '@/components/skill/FavoritesPane.vue';
import type { FavoriteCard } from '@/data/services/favoriteService';

const router = useRouter();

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
        <div class="page-sub">跨技能系集中查看，拖动可调整收藏顺序。</div>
      </div>
      <div class="page-header-actions">
        <PixelButton variant="ghost" @click="backToSkills">
          返回技能书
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
