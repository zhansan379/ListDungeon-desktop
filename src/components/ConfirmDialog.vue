<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useUiStore, type ConfirmRequest } from '@/stores/ui';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';

const ui = useUiStore();
const { confirmRequest } = storeToRefs(ui);

/** 退场动画期间沿用上一份内容，避免标题和正文先消失。 */
const lastRequest = ref<ConfirmRequest | null>(null);
watch(confirmRequest, (value) => {
  if (value) lastRequest.value = value;
});

const view = computed(() => confirmRequest.value ?? lastRequest.value);
</script>

<template>
  <PixelModal
    :visible="confirmRequest !== null"
    :title="view?.title ?? ''"
    :closeable="false"
    :z-index="500"
    @close="ui.settle(false)"
  >
    <div class="confirm-content">{{ view?.content }}</div>
    <div class="confirm-actions">
      <PixelButton
        v-if="view?.cancelText"
        data-autofocus
        variant="ghost"
        @click="ui.settle(false)"
      >
        {{ view.cancelText }}
      </PixelButton>
      <PixelButton
        :variant="view?.danger ? 'danger' : 'primary'"
        @click="ui.settle(true)"
      >
        {{ view?.confirmText }}
      </PixelButton>
    </div>
  </PixelModal>
</template>

<style scoped>
.confirm-content {
  font-size: var(--ld-fs-body-sm);
  line-height: 1.65;
  color: var(--ld-text);
}

.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--ld-space-8);
  margin-top: var(--ld-space-18);
}
</style>
