<script setup lang="ts">
defineProps<{ text: string }>();
</script>

<template>
  <div class="toast" role="status" aria-live="polite" aria-atomic="true">
    <span class="toast-text">{{ text }}</span>
  </div>
</template>
