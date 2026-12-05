<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  buildStudyChart,
  formatStudyDate,
  type StudyChartBar,
  type StudyDayPoint,
} from '@/domain/studyChart';
import { useRovingFocus } from '@/composables/useRovingFocus';
import { useI18n } from '@/i18n';

const props = defineProps<{
  days: StudyDayPoint[];
  today: string;
}>();

const { t } = useI18n();

const chart = computed(() =>
  buildStudyChart(props.days, { today: props.today }),
);
const picked = ref<string | null>(null);

/** 没有任何学习/预测数据时，保留图表骨架，避免整块图表消失。 */
const hasData = computed(() => chart.value.bars.some((bar) => bar.total > 0));

/** 骨架柱高固定，避免每次渲染跳动。 */
const SKELETON_BARS = [
  18, 30, 22, 46, 38, 60, 52, 74, 64, 88, 70, 96, 82, 68, 78, 58, 66, 48, 54,
  40, 34, 28, 22, 16,
];

function skeletonHeight(index: number): number {
  return SKELETON_BARS[index % SKELETON_BARS.length] ?? 20;
}

const { focusIndex, onKeydown } = useRovingFocus({
  count: () => chart.value.bars.length,
  selector: (index) => `[data-bar-index="${index}"]`,
  deltas: { ArrowLeft: -1, ArrowRight: 1 },
  homeEnd: true,
  onActivate: (index) => {
    const bar = chart.value.bars[index];
    if (bar) pick(bar.localDate);
  },
});

const activeIndex = computed(() => {
  if (focusIndex.value >= 0 && focusIndex.value < chart.value.bars.length) {
    return focusIndex.value;
  }
  const today = chart.value.bars.findIndex(
    (bar) => bar.localDate === props.today,
  );
  return today >= 0 ? today : 0;
});

watch(
  () => chart.value.bars,
  () => {
    if (focusIndex.value >= chart.value.bars.length) focusIndex.value = -1;
  },
);

const pickedBar = computed(
  () => chart.value.bars.find((bar) => bar.localDate === picked.value) ?? null,
);

const detailText = computed(() => {
  const bar = pickedBar.value;
  if (!bar) return '';
  const parts = [
    formatStudyDate(bar.localDate),
    t('components.studyChartTipNew', { count: bar.newCount }),
    t('components.studyChartTipReview', { count: bar.reviewCount }),
  ];
  if (bar.forecastCount > 0) {
    parts.push(
      t('components.studyChartTipForecast', { count: bar.forecastCount }),
    );
  }
  return parts.join(' · ');
});

function pick(localDate: string): void {
  picked.value = picked.value === localDate ? null : localDate;
}

function barLabel(bar: StudyChartBar): string {
  const parts = [
    bar.localDate.slice(5),
    t('components.studyChartTipNew', { count: bar.newCount }),
    t('components.studyChartTipReview', { count: bar.reviewCount }),
  ];
  if (bar.forecastCount > 0) {
    parts.push(
      t('components.studyChartTipForecast', { count: bar.forecastCount }),
    );
  }
  return parts.join(' · ');
}
</script>

<template>
  <div class="study-chart">
    <div class="study-legend">
      <div class="study-legend-item">
        <div class="study-dot is-new" />
        <span class="study-legend-text">
          {{ t('components.studyChartNew') }}
        </span>
      </div>
      <div class="study-legend-item">
        <div class="study-dot is-review" />
        <span class="study-legend-text">
          {{ t('components.studyChartReview') }}
        </span>
      </div>
      <div class="study-legend-item">
        <div class="study-dot is-forecast" />
        <span class="study-legend-text">
          {{ t('components.studyChartForecast') }}
        </span>
      </div>
    </div>

    <div class="study-plot">
      <div class="study-axis-y">
        <template v-if="hasData">
          <span class="study-axis-y-label">{{ chart.maxTotal }}</span>
          <span
            v-if="chart.midTotal !== chart.maxTotal"
            class="study-axis-y-label"
            >{{ chart.midTotal }}</span
          >
          <span class="study-axis-y-label">0</span>
        </template>
        <template v-else>
          <span v-for="line in 3" :key="line" class="study-axis-skel" />
        </template>
      </div>

      <div class="study-area">
        <div class="study-grid">
          <div class="study-grid-line" />
          <div
            v-if="chart.midTotal !== chart.maxTotal"
            class="study-grid-line"
          />
          <div class="study-grid-line is-base" />
        </div>

        <div
          v-if="hasData"
          class="study-bars"
          role="group"
          :aria-label="t('growth.studyChartAria')"
        >
          <div
            v-for="(bar, index) in chart.bars"
            :key="bar.localDate"
            class="study-bar-cell"
            :class="{ 'is-picked': picked === bar.localDate }"
            role="button"
            :tabindex="index === activeIndex ? 0 : -1"
            :aria-label="barLabel(bar)"
            :title="barLabel(bar)"
            :data-bar-index="index"
            @click="pick(bar.localDate)"
            @keydown="onKeydown($event, index)"
          >
            <div
              class="study-bar"
              :style="{
                height: `${bar.height}%`,
                '--bar-delay': `${80 + index * 10}ms`,
              }"
            >
              <div
                v-if="bar.forecastCount > 0"
                class="study-seg is-forecast"
                :style="{ height: `${bar.forecastShare}%` }"
              />
              <div
                v-if="bar.newCount > 0"
                class="study-seg is-new"
                :style="{ height: `${bar.newShare}%` }"
              />
              <div
                v-if="bar.reviewCount > 0"
                class="study-seg is-review"
                :style="{ height: `${bar.reviewShare}%` }"
              />
            </div>
          </div>
        </div>

        <div v-else class="study-bars is-skeleton" aria-hidden="true">
          <div
            v-for="index in chart.bars.length || 12"
            :key="index"
            class="study-bar-cell"
          >
            <div
              class="study-bar is-skeleton"
              :style="{ height: `${skeletonHeight(index)}%` }"
            />
          </div>
        </div>
      </div>
    </div>

    <div class="study-axis-x">
      <span
        v-for="(tick, index) in chart.ticks"
        :key="`${tick.label}-${index}`"
        class="study-axis-x-label"
        :class="{ 'is-today': tick.today }"
        >{{ tick.label }}</span
      >
    </div>

    <span v-if="detailText" class="study-detail">{{ detailText }}</span>
  </div>
</template>

<style scoped>
.study-chart {
  margin-top: var(--ld-space-12);
}

.study-legend {
  display: flex;
  gap: var(--ld-space-14);
  margin-bottom: var(--ld-space-8);
}

.study-legend-item {
  display: flex;
  align-items: center;
}

.study-dot {
  width: 8px;
  height: 8px;
  margin-right: 5px;
  border-radius: 2px;
}

.study-dot.is-new {
  background-color: var(--ld-accent);
}

.study-dot.is-review {
  background-color: var(--ld-accent-2);
}

.study-dot.is-forecast {
  background-color: var(--ld-muted);
  opacity: 0.4;
}

.study-legend-text {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.study-plot {
  display: flex;
}

.study-axis-y {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  flex: 0 0 auto;
  width: 20px;
  height: 156px;
  padding-right: 6px;
}

.study-axis-y-label {
  font-size: var(--ld-fs-micro);
  line-height: 1;
  text-align: right;
  color: var(--ld-muted);
  font-variant-numeric: tabular-nums;
}

.study-axis-skel {
  width: 12px;
  height: 6px;
  margin-left: auto;
  background-color: var(--ld-track);
}

.study-area {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 156px;
}

.study-grid {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  pointer-events: none;
}

.study-grid-line {
  height: 1px;
  background-color: var(--ld-line);
  opacity: 0.7;
}

.study-grid-line.is-base {
  opacity: 1;
}

.study-bars {
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 100%;
}

.study-bar-cell {
  display: flex;
  flex: 1;
  align-items: flex-end;
  justify-content: center;
  height: 100%;
  border-radius: 2px 2px 0 0;
}

.study-bar-cell.is-picked {
  background-color: var(--ld-accent-soft);
}

.study-bar {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 22px;
  overflow: hidden;
  border-radius: 2px 2px 0 0;
  transform-origin: bottom center;
  animation: study-bar-rise 300ms var(--ld-ease-arrive) var(--bar-delay) both;
}

@keyframes study-bar-rise {
  from {
    transform: scaleY(0);
  }
  to {
    transform: scaleY(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .study-bar {
    animation: none;
  }
}

.study-bar.is-skeleton {
  background-color: var(--ld-track);
  opacity: 0.9;
  animation: none;
}

.study-seg {
  width: 100%;
}

.study-seg.is-new {
  background-color: var(--ld-accent);
}

.study-seg.is-review {
  background-color: var(--ld-accent-2);
}

.study-seg.is-forecast {
  background-color: var(--ld-muted);
  background-image: repeating-linear-gradient(
    45deg,
    currentColor 0 1px,
    transparent 1px 4px
  );
  opacity: 0.4;
}

.study-axis-x {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
  padding-left: var(--ld-space-26);
}

.study-axis-x-label {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  font-variant-numeric: tabular-nums;
}

.study-axis-x-label.is-today {
  font-weight: 700;
  color: var(--ld-accent);
}

.study-detail {
  display: block;
  margin-top: 6px;
  font-size: var(--ld-fs-micro);
  text-align: right;
  color: var(--ld-text-soft);
  font-variant-numeric: tabular-nums;
}
</style>
