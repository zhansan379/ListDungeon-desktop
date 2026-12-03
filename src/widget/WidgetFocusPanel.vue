<script setup lang="ts">
import { computed } from 'vue';
import type { ActiveFocusTimer } from '@/domain/focus';

const props = defineProps<{
  timer: ActiveFocusTimer | null;
  starting: boolean;
  isFlow: boolean;
  clock: string;
  status: string;
  progress: number;
  showRing: boolean;
  error: string;
}>();

const emit = defineEmits<{ openFocus: [] }>();

const RING_RADIUS = 52;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const ringVisible = computed(
  () => props.showRing && props.timer?.mode === 'countdown',
);
const ringOffset = computed(() => RING_CIRCUMFERENCE * (1 - props.progress));
</script>

<template>
  <div class="widget-focus">
    <template v-if="timer">
      <div class="widget-focus-task">
        {{ timer.taskTitle || '自由专注' }}
      </div>
      <div
        class="widget-focus-ring"
        :class="{
          'is-plain': !showRing || timer.mode !== 'countdown',
        }"
      >
        <svg
          v-if="ringVisible"
          class="widget-ring"
          viewBox="0 0 120 120"
          aria-hidden="true"
        >
          <circle class="widget-ring-track" cx="60" cy="60" r="52" />
          <circle
            class="widget-ring-progress"
            cx="60"
            cy="60"
            r="52"
            :style="{
              strokeDasharray: `${RING_CIRCUMFERENCE}`,
              strokeDashoffset: `${ringOffset}`,
            }"
          />
        </svg>
        <span
          class="widget-focus-clock"
          :class="{
            'is-flow': isFlow,
            'is-long': clock.length > 5,
          }"
        >
          {{ clock }}
        </span>
      </div>
      <div class="widget-focus-status">{{ status }}</div>
      <button
        type="button"
        class="widget-choice widget-focus-open"
        @click="emit('openFocus')"
      >
        打开专注页
      </button>
    </template>
    <div v-else class="widget-focus-empty">
      <div class="widget-focus-task">
        {{ starting ? '正在开始专注…' : '当前没有进行中的专注' }}
      </div>
      <button
        type="button"
        class="widget-choice widget-focus-open"
        @click="emit('openFocus')"
      >
        去专注页
      </button>
    </div>
    <div v-if="error" class="widget-error" role="alert">
      {{ error }}
    </div>
  </div>
</template>

<style scoped>
.widget-focus {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 0;
  padding: 4px 18px 22px;
}

.widget-focus-task {
  max-width: 100%;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  line-height: 1.5;
  text-align: center;
  word-break: break-word;
  color: var(--wg-text);
}

.widget-focus-ring {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 160px;
  height: 160px;
  margin: 4px 0;
}

.widget-focus-ring.is-plain {
  width: auto;
  height: auto;
  min-height: 64px;
}

.widget-ring {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.widget-ring-track {
  fill: none;
  stroke: rgba(255, 255, 255, 0.12);
  stroke-width: 8;
}

.widget-ring-progress {
  fill: none;
  stroke: var(--wg-accent);
  stroke-width: 8;
  stroke-linecap: butt;
  transition: stroke-dashoffset 0.45s linear;
}

.widget-focus-clock {
  position: relative;
  z-index: 1;
  font-size: var(--ld-fs-timer);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: 1px;
  color: var(--wg-text);
}

.widget-focus-clock.is-flow {
  color: var(--wg-accent);
}

.widget-focus-clock.is-long {
  font-size: var(--ld-fs-hero);
}

.widget-focus-status {
  font-size: var(--ld-fs-caption);
  letter-spacing: 1px;
  color: var(--wg-muted);
}

.widget-choice.widget-focus-open {
  flex: none;
  min-width: 96px;
  min-height: 30px;
  padding: 0 14px;
}

.widget-focus-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  text-align: center;
}

.widget-focus .widget-error {
  width: 100%;
  margin: 2px 0 0;
}
</style>
