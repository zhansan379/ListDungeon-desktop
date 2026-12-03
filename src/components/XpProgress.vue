<script setup lang="ts">
import PixelProgress from '@/components/pixel/PixelProgress.vue';
import { useXpBarPercent } from '@/composables/useXpBarPercent';
import type { LevelInfo } from '@/domain/types';

/**
 * 经验条单独成组件：推进动画逐帧只重渲染这一小块，
 * 不带着整个任务列表一起 diff。
 */
const props = defineProps<{ level: LevelInfo }>();

const percent = useXpBarPercent(() => props.level);
</script>

<template>
  <PixelProgress :value="percent" :max="100" />
</template>
