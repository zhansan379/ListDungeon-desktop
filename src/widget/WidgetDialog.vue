<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useDialogFocus } from '@/composables/useDialogFocus';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    title: string;
    closeLabel?: string;
  }>(),
  { closeLabel: '关闭' },
);

const emit = defineEmits<{ close: [] }>();

const titleId = useId();
const box = ref<HTMLElement | null>(null);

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
          title="关闭"
          :aria-label="closeLabel"
          @click="emit('close')"
        >
          <PixelIcon name="close" :size="12" aria-hidden="true" />
        </button>
      </div>
      <slot />
      <div v-if="$slots.actions" class="widget-dialog-actions">
        <slot name="actions" />
      </div>
    </div>
  </div>
</template>
