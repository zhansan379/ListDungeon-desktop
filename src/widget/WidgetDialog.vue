<script setup lang="ts">
import { useId } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';

withDefaults(
  defineProps<{
    visible: boolean;
    title: string;
    closeLabel?: string;
  }>(),
  { closeLabel: '关闭' },
);

const emit = defineEmits<{ close: [] }>();

const titleId = useId();
</script>

<template>
  <div v-if="visible" class="widget-overlay" @click.self="emit('close')">
    <div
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
