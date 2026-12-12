<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import { storeToRefs } from 'pinia';
import { useRouter } from 'vue-router';
import {
  formatFocusDuration,
  formatHourRange,
  type FocusPeriod,
} from '@/domain/focus';
import { useFocusStatsStore } from '@/stores/focusStats';
import { useSegmentedThumb } from '@/composables/useSegmentedThumb';
import MiniCalendar from '@/components/quest/MiniCalendar.vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const focusStats = useFocusStatsStore();
const { data, period, customFrom, customTo, loading, error } =
  storeToRefs(focusStats);
const router = useRouter();
const { t } = useI18n();
const { labels } = useUiMode();

const periodRef = ref<HTMLElement | null>(null);
useSegmentedThumb(periodRef);

const rangeWrapRef = ref<HTMLElement | null>(null);
const rangePanelRef = ref<HTMLElement | null>(null);
const rangeOpen = ref(false);

const PERIODS: Array<{ key: FocusPeriod; labelKey: string }> = [
  { key: 'day', labelKey: 'focus.stats.today' },
  { key: 'week', labelKey: 'focus.stats.week' },
  { key: 'month', labelKey: 'focus.stats.month' },
  { key: 'custom', labelKey: 'focus.stats.custom' },
];

const COLORS = [
  'var(--ld-chart-1)',
  'var(--ld-chart-2)',
  'var(--ld-chart-3)',
  'var(--ld-chart-4)',
  'var(--ld-chart-5)',
  'var(--ld-chart-6)',
  'var(--ld-chart-7)',
];

const hourLabels = computed(() => [
  t('focus.stats.hour0'),
  t('focus.stats.hour6'),
  t('focus.stats.hour12'),
  t('focus.stats.hour18'),
  t('focus.stats.hour23'),
]);

/** 骨架屏里的占位柱高，固定值避免每次加载跳动。 */
const SKELETON_BARS = [
  18, 30, 22, 46, 38, 60, 52, 74, 64, 88, 70, 96, 82, 68, 78, 58, 66, 48, 54,
  40, 34, 28, 22, 16,
];

const totalText = computed(() =>
  formatFocusDuration(data.value?.stats.totalMs ?? 0),
);
const overtimeText = computed(() =>
  formatFocusDuration(data.value?.stats.overtimeMs ?? 0),
);
const overtimeLabel = computed(() =>
  overtimeText.value.startsWith('<')
    ? overtimeText.value
    : `+${overtimeText.value}`,
);
const breakText = computed(() => formatFocusDuration(data.value?.breakMs ?? 0));
const hasOvertime = computed(() => (data.value?.stats.overtimeMs ?? 0) > 0);
const hasBreak = computed(() => (data.value?.breakMs ?? 0) > 0);

const slices = computed(() => {
  const stats = data.value?.stats;
  if (!stats || stats.totalMs <= 0) return [];
  let cursor = 0;
  return stats.slices.map((slice, index) => {
    const percent = (slice.ms / stats.totalMs) * 100;
    const offset = -cursor;
    cursor += percent;
    return {
      key: slice.key,
      label: slice.label,
      color: COLORS[index % COLORS.length] ?? COLORS[0],
      percent,
      offset,
      durationText: formatFocusDuration(slice.ms),
    };
  });
});

const maxHourMs = computed(() =>
  Math.max(1, ...(data.value?.stats.byHour ?? [])),
);

const hourBars = computed(() => {
  const stats = data.value?.stats;
  if (!stats) return [];
  return stats.byHour.map((ms, hour) => ({
    hour,
    height: ms > 0 ? Math.max(4, (ms / maxHourMs.value) * 100) : 0,
    peak: stats.peakHour === hour && stats.peakMs > 0,
  }));
});

const peakText = computed(() => {
  const stats = data.value?.stats;
  if (!stats || stats.peakHour === null || stats.peakMs <= 0) return '';
  return t('focus.stats.peak', { range: formatHourRange(stats.peakHour) });
});

const hourSummary = computed(() => {
  const stats = data.value?.stats;
  if (!stats || stats.peakHour === null || stats.peakMs <= 0) {
    return t('focus.stats.hoursSummary');
  }
  return t('focus.stats.hoursPeakSummary', {
    range: formatHourRange(stats.peakHour),
  });
});

function customButton(): HTMLElement | null {
  return (
    rangeWrapRef.value?.querySelector<HTMLElement>('[data-period="custom"]') ??
    null
  );
}

async function focusRange(): Promise<void> {
  await nextTick();
  const panel = rangePanelRef.value;
  if (!panel) return;
  const target =
    panel.querySelector<HTMLElement>('.mini-cal-cell.is-selected') ??
    panel.querySelector<HTMLElement>('.mini-cal-cell.is-today');
  target?.focus({ preventScroll: true });
}

function choosePeriod(value: FocusPeriod): void {
  if (value === 'custom') {
    // 只负责开合浮层；真正选完日期范围再切换周期和查询，避免图表闪一下。
    rangeOpen.value = !rangeOpen.value;
    if (rangeOpen.value) void focusRange();
    return;
  }
  rangeOpen.value = false;
  void focusStats.setPeriod(value);
}

function setRange(start: string, end: string): void {
  void focusStats.setCustomRange(start, end);
  // 第一次点击只落下起点（start === end），等第二次选完再收起浮层。
  if (start !== end) {
    rangeOpen.value = false;
    void nextTick(() => customButton()?.focus({ preventScroll: true }));
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!rangeOpen.value) return;
  const wrap = rangeWrapRef.value;
  if (wrap && event.target instanceof Node && wrap.contains(event.target)) {
    return;
  }
  rangeOpen.value = false;
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !rangeOpen.value) return;
  rangeOpen.value = false;
  void nextTick(() => customButton()?.focus({ preventScroll: true }));
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown);
  document.addEventListener('keydown', onDocumentKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown);
  document.removeEventListener('keydown', onDocumentKeydown);
});

watch(period, (value) => {
  if (value !== 'custom') rangeOpen.value = false;
});

function go(path: string): void {
  void router.push(path);
}
</script>

<template>
  <section class="panel focus-stats">
    <div class="panel-title">{{ t('focus.stats.title') }}</div>

    <div ref="rangeWrapRef" class="focus-periods-wrap">
      <div ref="periodRef" class="segmented focus-periods">
        <button
          v-for="item in PERIODS"
          :key="item.key"
          type="button"
          class="segmented-item"
          :class="{
            'is-active': rangeOpen
              ? item.key === 'custom'
              : period === item.key,
          }"
          :data-period="item.key"
          :aria-haspopup="item.key === 'custom' ? 'dialog' : undefined"
          :aria-expanded="item.key === 'custom' ? rangeOpen : undefined"
          @click="choosePeriod(item.key)"
        >
          {{ t(item.labelKey) }}
        </button>
      </div>

      <div
        v-if="rangeOpen"
        ref="rangePanelRef"
        class="focus-range-popover"
        role="dialog"
        :aria-label="t('focus.stats.customAria')"
        tabindex="-1"
      >
        <MiniCalendar
          mode="range"
          :range-start="customFrom"
          :range-end="customTo"
          @pick-range="setRange"
        />
      </div>
    </div>

    <div v-if="error" class="error-box" role="alert">
      <span class="error-text">{{ error }}</span>
      <PixelButton variant="ghost" size="sm" @click="focusStats.load()">
        {{ t('common.retry') }}
      </PixelButton>
    </div>

    <div
      v-else-if="loading && !data"
      class="focus-skeleton"
      role="status"
      aria-busy="true"
    >
      <span class="focus-sr-only">{{ t('focus.stats.loading') }}</span>

      <div class="focus-summary" aria-hidden="true">
        <div class="focus-summary-item">
          <span class="focus-skel is-value" />
          <span class="focus-skel is-label" />
        </div>
        <div class="focus-summary-item">
          <span class="focus-skel is-value is-short" />
          <span class="focus-skel is-label is-short" />
        </div>
      </div>

      <div class="focus-distribution" aria-hidden="true">
        <div class="focus-skel-donut">
          <span class="focus-skel is-donut-center" />
        </div>
        <div class="focus-legend">
          <div v-for="row in 3" :key="row" class="focus-legend-row">
            <span class="focus-skel is-dot" />
            <span class="focus-skel is-line" />
            <span class="focus-skel is-value is-tiny" />
          </div>
        </div>
      </div>

      <div class="focus-hours" aria-hidden="true">
        <div class="focus-hours-head">
          <span class="focus-skel is-label" />
          <span class="focus-skel is-label is-short" />
        </div>
        <div class="focus-hour-bars focus-skel-bars">
          <div
            v-for="(height, index) in SKELETON_BARS"
            :key="index"
            class="focus-hour-track"
          >
            <div
              class="focus-hour-bar is-skeleton"
              :style="{ height: `${height}%` }"
            />
          </div>
        </div>
        <div class="focus-hour-axis">
          <span v-for="label in hourLabels" :key="label">{{ label }}</span>
        </div>
      </div>
    </div>

    <template v-else-if="!data || data.stats.totalMs <= 0">
      <div
        class="focus-placeholder"
        role="img"
        :aria-label="t('focus.stats.emptyAria')"
      >
        <div class="focus-summary">
          <div class="focus-summary-item">
            <span class="focus-summary-value is-placeholder">
              {{ t('focus.domain.zeroMin') }}
            </span>
            <span class="focus-summary-label">{{
              t('focus.stats.focus')
            }}</span>
          </div>
        </div>

        <div class="focus-distribution">
          <div class="focus-donut">
            <svg class="focus-donut-svg" viewBox="0 0 42 42" aria-hidden="true">
              <circle
                class="focus-donut-track"
                cx="21"
                cy="21"
                r="15.9155"
                pathLength="100"
              />
            </svg>
            <div class="focus-donut-center">
              <span class="focus-donut-total">
                {{ t('focus.domain.zeroMin') }}
              </span>
              <span class="focus-donut-sub">
                {{ t('focus.stats.sessions', { count: 0 }) }}
              </span>
            </div>
          </div>

          <div class="focus-legend">
            <div class="focus-legend-row is-placeholder">
              <span
                class="focus-legend-dot is-placeholder"
                aria-hidden="true"
              />
              <span class="focus-legend-label">
                {{ t('focus.stats.noRecord') }}
              </span>
              <span class="focus-legend-value">—</span>
            </div>
          </div>
        </div>

        <div class="focus-hours">
          <div class="focus-hours-head">
            <span class="focus-hours-title">{{ t('focus.stats.hours') }}</span>
            <span class="focus-hours-peak">{{ t('focus.stats.noPeak') }}</span>
          </div>
          <div
            class="focus-hour-bars is-placeholder"
            role="img"
            :aria-label="t('focus.stats.hoursEmptyAria')"
          >
            <div v-for="hour in 24" :key="hour" class="focus-hour-track">
              <div class="focus-hour-bar is-placeholder" />
            </div>
          </div>
          <div class="focus-hour-axis" aria-hidden="true">
            <span v-for="label in hourLabels" :key="label">{{ label }}</span>
          </div>
        </div>
      </div>

      <div class="focus-empty">
        <span>{{ t('focus.stats.empty') }}</span>
        <PixelButton variant="ghost" size="sm" @click="go('/focus')">
          {{ t('focus.page.startFocus') }}
        </PixelButton>
      </div>
    </template>

    <template v-else>
      <div class="focus-summary">
        <div class="focus-summary-item">
          <span class="focus-summary-value">{{ totalText }}</span>
          <span class="focus-summary-label">{{ t('focus.stats.focus') }}</span>
        </div>
        <div v-if="hasOvertime" class="focus-summary-item">
          <span class="focus-summary-value is-flow">{{ overtimeLabel }}</span>
          <span class="focus-summary-label">{{ labels.flowShort }}</span>
        </div>
        <div v-if="hasBreak" class="focus-summary-item">
          <span class="focus-summary-value">{{ breakText }}</span>
          <span class="focus-summary-label">{{ t('focus.stats.rest') }}</span>
        </div>
      </div>

      <div class="focus-distribution">
        <div class="focus-donut">
          <svg class="focus-donut-svg" viewBox="0 0 42 42" aria-hidden="true">
            <circle
              class="focus-donut-track"
              cx="21"
              cy="21"
              r="15.9155"
              pathLength="100"
            />
            <circle
              v-for="slice in slices"
              :key="slice.key"
              class="focus-donut-slice"
              cx="21"
              cy="21"
              r="15.9155"
              pathLength="100"
              :style="{
                stroke: slice.color,
                strokeDasharray: `${slice.percent} ${100 - slice.percent}`,
                strokeDashoffset: slice.offset,
              }"
            />
          </svg>
          <div class="focus-donut-center">
            <span class="focus-donut-total">{{ totalText }}</span>
            <span class="focus-donut-sub">
              {{
                t('focus.stats.sessions', {
                  count: data?.stats.sessionCount ?? 0,
                })
              }}
            </span>
          </div>
        </div>

        <div class="focus-legend">
          <div
            v-for="slice in slices"
            :key="slice.key"
            class="focus-legend-row"
          >
            <span
              class="focus-legend-dot"
              :style="{ backgroundColor: slice.color }"
              aria-hidden="true"
            />
            <span class="focus-legend-label">{{ slice.label }}</span>
            <span class="focus-legend-value">{{ slice.durationText }}</span>
          </div>
        </div>
      </div>

      <div class="focus-hours">
        <div class="focus-hours-head">
          <span class="focus-hours-title">{{ t('focus.stats.hours') }}</span>
          <span v-if="peakText" class="focus-hours-peak">{{ peakText }}</span>
        </div>
        <div class="focus-hour-bars" role="img" :aria-label="hourSummary">
          <div v-for="bar in hourBars" :key="bar.hour" class="focus-hour-track">
            <div
              class="focus-hour-bar"
              :class="{ 'is-peak': bar.peak }"
              :style="{ height: `${bar.height}%` }"
            />
          </div>
        </div>
        <div class="focus-hour-axis" aria-hidden="true">
          <span v-for="label in hourLabels" :key="label">{{ label }}</span>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.focus-periods-wrap {
  position: relative;
  width: fit-content;
  margin-bottom: var(--ld-space-10);
}

.focus-range-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 200;
  width: 300px;
  max-width: calc(100vw - 48px);
  padding: var(--ld-space-8);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  box-shadow: 0 10px 24px var(--ld-shadow);
}

/* 区间底色用更轻的层次，避免荧光强调色铺满整段日期。 */
.focus-range-popover :deep(.mini-cal-cell.is-in-range) {
  background-color: var(--ld-bg-alt);
}

.focus-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.focus-skel {
  display: block;
  background-color: var(--ld-track);
  border-radius: 2px;
}

.focus-skel.is-value {
  width: 76px;
  height: 20px;
}

.focus-skel.is-value.is-short {
  width: 50px;
}

.focus-skel.is-value.is-tiny {
  width: 30px;
  height: 10px;
}

.focus-skel.is-label {
  width: 34px;
  height: 10px;
  margin-top: 7px;
}

.focus-skel.is-label.is-short {
  width: 22px;
  margin-top: 0;
}

.focus-skel.is-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  margin-right: 7px;
  border-radius: 50%;
}

.focus-skel.is-line {
  flex: 1;
  height: 10px;
  margin: 0 var(--ld-space-8);
}

.focus-skel-donut {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 132px;
  height: 132px;
  border: 10px solid var(--ld-track);
  border-radius: 50%;
}

.focus-skel.is-donut-center {
  width: 54px;
  height: 14px;
}

.focus-skel-bars .focus-hour-bar.is-skeleton {
  background-color: var(--ld-track);
  border-top: 0;
  opacity: 0.9;
}

.focus-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-12);
  padding: var(--ld-space-12) 0 2px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.focus-summary {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ld-space-8) var(--ld-space-16);
  margin-top: 4px;
}

.focus-summary-item {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 2px;
}

.focus-summary-value {
  font-size: var(--ld-fs-number);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--ld-ink);
}

/* 侧栏最窄时（约 1040 窗口的双栏布局）22px 三块会挤成两行，降一档保住单行。
   容器查询按面板自身宽度判断，与窗口宽度和侧栏布局无关。 */
.focus-stats {
  container-type: inline-size;
}

@container (max-width: 360px) {
  .focus-summary-value {
    font-size: var(--ld-fs-section);
  }
}

.focus-summary-value.is-flow {
  color: var(--ld-accent);
}

.focus-summary-value.is-placeholder,
.focus-placeholder .focus-donut-total {
  color: var(--ld-faint);
}

.focus-summary-label {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.focus-distribution {
  display: flex;
  align-items: center;
  gap: var(--ld-space-20);
  margin-top: var(--ld-space-16);
}

.focus-donut {
  position: relative;
  flex: 0 0 auto;
  width: 132px;
  height: 132px;
}

.focus-donut-svg {
  display: block;
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.focus-donut-track,
.focus-donut-slice {
  fill: none;
  stroke-width: 6;
}

.focus-donut-track {
  stroke: var(--ld-track);
}

.focus-donut-center {
  position: absolute;
  inset: var(--ld-space-22);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 0 6px;
  background-color: var(--ld-panel);
  border-radius: 50%;
  text-align: center;
}

.focus-donut-total {
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
  color: var(--ld-ink);
}

.focus-donut-sub {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.focus-legend {
  flex: 1;
  min-width: 0;
}

.focus-legend-row {
  display: flex;
  align-items: center;
  padding: 3px 0;
}

.focus-legend-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  margin-right: 7px;
  border-radius: 50%;
}

.focus-legend-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-note);
  color: var(--ld-text);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.focus-legend-value {
  flex: 0 0 auto;
  margin-left: var(--ld-space-8);
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--ld-muted);
}

.focus-legend-dot.is-placeholder {
  background-color: var(--ld-track);
}

.focus-legend-row.is-placeholder .focus-legend-label,
.focus-legend-row.is-placeholder .focus-legend-value {
  color: var(--ld-faint);
}

.focus-hours {
  margin-top: var(--ld-space-18);
}

.focus-hours-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--ld-space-8);
}

.focus-hours-title {
  font-size: var(--ld-fs-caption);
  color: var(--ld-ink);
}

.focus-hours-peak {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.focus-hour-bars {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 120px;
  margin-top: var(--ld-space-8);
  padding-bottom: 2px;
  border-bottom: 1px solid var(--ld-line);
}

.focus-hour-track {
  display: flex;
  flex: 1;
  align-items: flex-end;
  height: 100%;
}

.focus-hour-bar {
  width: 100%;
  background-color: var(--ld-accent-strong);
  border-top: 1px solid var(--ld-accent-deep);
  border-radius: 1px 1px 0 0;
  opacity: 0.85;
}

.focus-hour-bar.is-peak {
  background-color: var(--ld-accent);
  opacity: 1;
}

.focus-hour-bar.is-placeholder {
  height: 10%;
  background-color: var(--ld-track);
  border-top-color: var(--ld-line);
  opacity: 0.8;
}

.focus-hour-bars.is-placeholder {
  opacity: 0.85;
}

.focus-hour-axis {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}
</style>
