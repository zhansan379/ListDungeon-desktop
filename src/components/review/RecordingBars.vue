<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';

const props = defineProps<{
  values: number[];
  active?: boolean;
}>();

const canvas = ref<HTMLCanvasElement | null>(null);
let observer: ResizeObserver | null = null;

function draw(): void {
  const el = canvas.value;
  if (!el) return;
  const width = el.clientWidth;
  const height = el.clientHeight;
  if (width <= 0 || height <= 0) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pixels = Math.round(width * dpr);
  const lines = Math.round(height * dpr);
  if (el.width !== pixels || el.height !== lines) {
    el.width = pixels;
    el.height = lines;
  }

  const ctx = el.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const values = props.values;
  if (values.length === 0) {
    ctx.globalAlpha = 0.35;
    ctx.fillRect(0, height - 1, width, 1);
    return;
  }

  const slot = width / values.length;
  const gap = Math.max(1, Math.min(3, slot * 0.35));
  const barWidth = Math.max(1, slot - gap);
  ctx.fillStyle = getComputedStyle(el).color || 'currentColor';

  for (let index = 0; index < values.length; index += 1) {
    const value = Math.max(0, Math.min(1, values[index] ?? 0));
    const barHeight = Math.max(1, value * height);
    ctx.fillRect(index * slot, height - barHeight, barWidth, barHeight);
  }
}

watch(
  () => props.values,
  () => draw(),
);
watch(
  () => props.active,
  () => draw(),
);

onMounted(() => {
  draw();
  if (typeof ResizeObserver !== 'undefined' && canvas.value) {
    observer = new ResizeObserver(() => draw());
    observer.observe(canvas.value);
  }
});

onUnmounted(() => observer?.disconnect());
</script>

<template>
  <canvas
    ref="canvas"
    class="recording-bars"
    :class="{ 'is-active': active }"
    aria-hidden="true"
  />
</template>

<style scoped>
.recording-bars {
  display: block;
  width: 100%;
  height: 30px;
  color: var(--ld-accent-dark);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-line);
  cursor: pointer;
}

.recording-bars.is-active {
  color: var(--ld-accent);
}
</style>
