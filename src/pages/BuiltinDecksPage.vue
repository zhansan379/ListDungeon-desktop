<script setup lang="ts">
import { useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import BuiltinDecksPane from '@/components/deck/BuiltinDecksPane.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const router = useRouter();
const { t } = useI18n();
const { labels } = useUiMode();

function openDeck(deckId: string): void {
  void router.push({ path: '/decks', query: { deckId } });
}

function backToDecks(): void {
  void router.push('/decks');
}
</script>

<template>
  <div class="builtin-page">
    <header class="page-header">
      <div class="page-header-actions">
        <PixelButton variant="ghost" @click="backToDecks">
          <PixelIcon name="arrow-left" :size="14" aria-hidden="true" />
          {{ t('deck.backToLibrary', { library: labels.deckLibrary }) }}
        </PixelButton>
      </div>
    </header>

    <BuiltinDecksPane @open="openDeck" />
  </div>
</template>

<style scoped>
.builtin-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
</style>
