<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useDialogFocus } from '@/composables/useDialogFocus';
import { useI18n } from '@/i18n';

const props = defineProps<{
  visible: boolean;
  title: string;
  closeLabel?: string;
}>();

const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();

const titleId = useId();
const box = ref<HTMLElement | null>(null);
const closeText = computed(() => props.closeLabel ?? t('common.close'));

useDialogFocus(
  computed(() => props.visible),
  box,
  () => emit('close'),
);
</script>

<template>
  <div v-if="visible" class="widget-overlay" @click.self="emit('close')">
    <div
      ref="box"
      class="widget-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
    >
      <div class="widget-dialog-head">
        <span :id="titleId">{{ title }}</span>
        <button
          type="button"
          class="widget-action"
          :title="t('common.close')"
          :aria-label="closeText"
          @click="emit('close')"
        >
          <PixelIcon name="close" :size="12" aria-hidden="true" />
        </button>
      </div>
      <div class="widget-dialog-body">
        <slot />
      </div>
      <div v-if="$slots.actions" class="widget-dialog-actions">
        <slot name="actions" />
      </div>
    </div>
  </div>
</template>
