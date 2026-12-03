<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  value: number;
  max: number;
}>();

const percent = computed(() => {
  if (!props.max || props.max <= 0) return 0;
  return Math.min(100, Math.max(0, (props.value / props.max) * 100));
});
</script>

<template>
  <div class="track">
    <div class="fill" :style="{ width: `${percent}%` }" />
  </div>
</template>

<style scoped>
.track {
  height: 12px;
  overflow: hidden;
  background-color: var(--ld-track);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
}

.fill {
  height: 100%;
  background-color: var(--ld-accent);
}
</style>
