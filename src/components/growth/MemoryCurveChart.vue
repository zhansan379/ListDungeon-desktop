<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { MemoryCurve } from '@/domain/memoryCurve';
import { useI18n } from '@/i18n';

const props = defineProps<{ curve: MemoryCurve }>();
const { t } = useI18n();

const HEIGHT = 200;
const LEFT = 44;
const RIGHT = 26;
const TOP = 12;
const BOTTOM = 26;
const MIN_WIDTH = 320;
const PLOT_H = HEIGHT - TOP - BOTTOM;

/**
 * viewBox 宽度跟随容器实际像素，保证 SVG 内 1 单位 = 1 CSS px。
 * 固定 viewBox 再拉伸会把 11px 的轴标放大到 15px 左右，和 ECharts 图表字号不一致。
 */
const host = ref<HTMLDivElement | null>(null);
const width = ref(640);
let observer: ResizeObserver | null = null;

onMounted(() => {
  const el = host.value;
  if (!el) return;
  const sync = () => {
    const next = Math.max(MIN_WIDTH, Math.round(el.clientWidth));
    if (next > 0 && next !== width.value) width.value = next;
  };
  sync();
  observer = new ResizeObserver(sync);
  observer.observe(el);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});

const PLOT_W = computed(() => width.value - LEFT - RIGHT);
const rightEdge = computed(() => width.value - RIGHT);

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

const points = computed(() => props.curve.points);
const hasData = computed(() => points.value.length > 0);
/** 空态保留横轴日期，用固定刻度撑起图表骨架。 */
const axisDays = computed(() =>
  hasData.value ? points.value.map((point) => point.day) : [0, 1, 2, 4, 6, 8],
);

function xAt(index: number): number {
  return LEFT + (PLOT_W.value / Math.max(1, axisDays.value.length - 1)) * index;
}

function yAt(value: number): number {
  return TOP + (1 - clamp01(value)) * PLOT_H;
}

const skeletonPath = computed(
  () => `M${LEFT} ${yAt(0.5)} L${rightEdge.value} ${yAt(0.5)}`,
);

const gridLines = computed(() =>
  [0, 25, 50, 75, 100].map((value) => ({ value, y: yAt(value / 100) })),
);

const personalPath = computed(() =>
  points.value
    .map((point, index) => {
      const command = index === 0 ? 'M' : 'L';
      return `${command}${xAt(index).toFixed(2)} ${yAt(point.personal).toFixed(2)}`;
    })
    .join(' '),
);

const ebbinghausPath = computed(() =>
  points.value
    .map((point, index) => {
      const command = index === 0 ? 'M' : 'L';
      return `${command}${xAt(index).toFixed(2)} ${yAt(point.ebbinghaus).toFixed(2)}`;
    })
    .join(' '),
);

function dayLabel(day: number): string {
  if (day === 0) return t('domain.studyToday');
  if (day === 1) return t('domain.studyTomorrow');
  if (day === 2) return t('domain.studyDayAfter');
  return t('domain.studyInDays', { count: day });
}

const summary = computed(() => {
  const first = points.value[0];
  const last = points.value[points.value.length - 1];
  if (!first || !last) return t('growth.forgettingCurve');
  const percent = (value: number): string => `${Math.round(value * 100)}%`;
  return t('growth.curveSummary', {
    today: percent(first.personal),
    day: dayLabel(last.day),
    personal: percent(last.personal),
    baseline: percent(last.ebbinghaus),
  });
});
</script>

<template>
  <div ref="host" class="memory-curve">
    <svg
      class="memory-curve-plot"
      :viewBox="`0 0 ${width} ${HEIGHT}`"
      role="img"
      :aria-label="summary"
    >
      <g class="memory-curve-grid" aria-hidden="true">
        <g v-for="line in gridLines" :key="line.value">
          <line :x1="LEFT" :x2="rightEdge" :y1="line.y" :y2="line.y" />
          <text class="memory-curve-axis" :x="LEFT - 6" :y="line.y + 3">
            {{ line.value }}%
          </text>
        </g>
      </g>

      <g aria-hidden="true">
        <text
          v-for="(day, index) in axisDays"
          :key="`x-${day}`"
          class="memory-curve-axis memory-curve-axis-x"
          :class="{ 'is-today': index === 0 && hasData }"
          :x="xAt(index)"
          :y="HEIGHT - 8"
        >
          {{ dayLabel(day) }}
        </text>
      </g>

      <path
        v-if="!hasData"
        class="memory-curve-line is-skeleton"
        :d="skeletonPath"
        aria-hidden="true"
      />
      <template v-else>
        <path
          class="memory-curve-line is-baseline"
          :d="ebbinghausPath"
          aria-hidden="true"
        />
        <path
          class="memory-curve-line is-personal"
          :d="personalPath"
          aria-hidden="true"
        />

        <g aria-hidden="true">
          <circle
            v-for="(point, index) in points"
            :key="`b-${point.day}`"
            class="memory-curve-dot is-baseline"
            :cx="xAt(index)"
            :cy="yAt(point.ebbinghaus)"
            r="2.4"
          />
          <circle
            v-for="(point, index) in points"
            :key="`p-${point.day}`"
            class="memory-curve-dot is-personal"
            :cx="xAt(index)"
            :cy="yAt(point.personal)"
            r="2.4"
          />
        </g>
      </template>
    </svg>

    <div class="memory-curve-legend">
      <span class="memory-curve-legend-item">
        <span class="memory-curve-swatch is-personal" aria-hidden="true" />
        {{ t('growth.legendMine') }}
      </span>
      <span class="memory-curve-legend-item">
        <span class="memory-curve-swatch is-baseline" aria-hidden="true" />
        {{ t('growth.legendEbbinghaus') }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.memory-curve {
  margin-top: 2px;
}

.memory-curve-plot {
  display: block;
  width: 100%;
  height: auto;
}

.memory-curve-grid line {
  stroke: var(--ld-line);
  stroke-width: 1;
}

.memory-curve-axis {
  font-size: var(--ld-fs-micro);
  fill: var(--ld-muted);
  text-anchor: end;
  font-variant-numeric: tabular-nums;
}

.memory-curve-axis-x {
  text-anchor: middle;
}

.memory-curve-axis-x.is-today {
  fill: var(--ld-accent);
  font-weight: 700;
}

.memory-curve-line {
  fill: none;
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* 空态用灰色虚线撑住图表骨架，不伪造真实数据。 */
.memory-curve-line.is-skeleton {
  stroke: var(--ld-track);
  stroke-width: 3;
  stroke-dasharray: 5 6;
}

.memory-curve-line.is-personal,
.memory-curve-dot.is-personal {
  stroke: var(--ld-warn);
}

.memory-curve-line.is-baseline,
.memory-curve-dot.is-baseline {
  stroke: var(--ld-accent-2);
}

.memory-curve-dot {
  fill: var(--ld-panel);
  stroke-width: 1.8;
}

.memory-curve-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px var(--ld-space-18);
  margin-top: 6px;
}

.memory-curve-legend-item {
  display: inline-flex;
  align-items: center;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.memory-curve-swatch {
  width: 14px;
  height: 2px;
  margin-right: 6px;
}

.memory-curve-swatch.is-personal {
  background-color: var(--ld-warn);
}

.memory-curve-swatch.is-baseline {
  background-color: var(--ld-accent-2);
}
</style>
