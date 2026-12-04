<script setup lang="ts">
import { useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import BuiltinDecksPane from '@/components/skill/BuiltinDecksPane.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const router = useRouter();
const { t } = useI18n();
const { labels } = useUiMode();

function openDeck(deckId: string): void {
  void router.push({ path: '/skills', query: { deckId } });
}

function backToSkills(): void {
  void router.push('/skills');
}
</script>

<template>
  <div class="builtin-page">
    <header class="page-header">
      <div class="page-header-actions">
        <PixelButton variant="ghost" @click="backToSkills">
          <PixelIcon name="arrow-left" :size="14" aria-hidden="true" />
          {{ t('skill.backToLibrary', { library: labels.deckLibrary }) }}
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
