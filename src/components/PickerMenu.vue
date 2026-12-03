<script setup lang="ts">
defineProps<{
  open: boolean;
  /** 靠近面板底部时向上展开，避免被裁掉 */
  up?: boolean;
}>();
</script>

<template>
  <div v-if="open" class="picker-menu" :class="{ 'is-up': up }">
    <slot />
  </div>
</template>

<style scoped>
.picker-menu {
  position: absolute;
  top: 100%;
  right: 6px;
  left: 6px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  padding: 4px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  box-shadow: 0 10px 24px var(--ld-shadow);
}

.picker-menu.is-up {
  top: auto;
  bottom: 100%;
}
</style>
