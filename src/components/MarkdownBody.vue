<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ html: string }>();
const safeHtml = computed(() => props.html);
</script>

<template>
  <div class="markdown-body" v-html="safeHtml" />
</template>

<style scoped>
.markdown-body {
  font-size: var(--ld-fs-body);
  line-height: 1.75;
  color: var(--ld-ink);
  word-break: break-word;
  overflow-wrap: anywhere;
}

.markdown-body :deep(img) {
  max-width: 100%;
  height: auto;
}

.markdown-body :deep(table) {
  width: 100%;
  border-collapse: collapse;
}

.markdown-body :deep(th),
.markdown-body :deep(td) {
  padding: 4px var(--ld-space-8);
  border: 1px solid var(--ld-line);
}

.markdown-body :deep(h1) {
  font-size: var(--ld-fs-md-1);
}

.markdown-body :deep(h2) {
  font-size: var(--ld-fs-md-2);
}

.markdown-body :deep(h3) {
  font-size: var(--ld-fs-md-3);
}

.markdown-body :deep(h4) {
  font-size: var(--ld-fs-md-4);
}

.markdown-body :deep(h5) {
  font-size: var(--ld-fs-md-5);
}

.markdown-body :deep(h6) {
  font-size: var(--ld-fs-md-6);
}

.markdown-body :deep(pre) {
  font-size: var(--ld-fs-caption);
}
</style>
