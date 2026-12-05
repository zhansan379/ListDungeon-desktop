<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useI18n } from '@/i18n';
import WidgetDialog from './WidgetDialog.vue';

const props = defineProps<{
  visible: boolean;
  opacity: number;
  autoHideRail: boolean;
  showSteps: boolean;
  showQuadrants: boolean;
  showFocusRing: boolean;
  focusMinutes: number;
  focusAutoHide: boolean;
  /** 主窗口开启四象限后，才提供 Windows 组件自己的显示开关。 */
  quadrantAvailable: boolean;
}>();

const emit = defineEmits<{
  close: [];
  'update:opacity': [value: number];
  'update:autoHideRail': [value: boolean];
  'update:showSteps': [value: boolean];
  'update:showQuadrants': [value: boolean];
  'update:showFocusRing': [value: boolean];
  'update:focusMinutes': [value: number];
  'update:focusAutoHide': [value: boolean];
}>();

const FOCUS_MINUTES = [25, 35, 45] as const;

const { t } = useI18n();

const sliderRef = ref<HTMLInputElement | null>(null);

const opacityValue = computed({
  get: () => props.opacity,
  set: (value: number) => emit('update:opacity', value),
});

const autoHideRailValue = computed({
  get: () => props.autoHideRail,
  set: (value: boolean) => emit('update:autoHideRail', value),
});

const showStepsValue = computed({
  get: () => props.showSteps,
  set: (value: boolean) => emit('update:showSteps', value),
});

const showQuadrantsValue = computed({
  get: () => props.showQuadrants,
  set: (value: boolean) => emit('update:showQuadrants', value),
});

const showFocusRingValue = computed({
  get: () => props.showFocusRing,
  set: (value: boolean) => emit('update:showFocusRing', value),
});

const focusAutoHideValue = computed({
  get: () => props.focusAutoHide,
  set: (value: boolean) => emit('update:focusAutoHide', value),
});

watch(
  () => props.visible,
  (visible) => {
    if (visible) void nextTick(() => sliderRef.value?.focus());
  },
);
</script>

<template>
  <WidgetDialog
    :visible="visible"
    :title="t('widget.settings.title')"
    :close-label="t('widget.settings.close')"
    @close="emit('close')"
  >
    <div class="widget-setting-row">
      <span class="widget-setting-label">
        <PixelIcon name="drop" :size="12" aria-hidden="true" />
        <span>{{ t('widget.settings.opacity') }}</span>
      </span>
      <span class="widget-setting-value">{{ opacity }}%</span>
    </div>
    <input
      ref="sliderRef"
      v-model.number="opacityValue"
      class="widget-opacity"
      type="range"
      min="30"
      max="100"
      step="1"
      :aria-label="t('widget.settings.opacityAria')"
    />
    <div class="widget-setting-divider" />
    <label class="widget-setting-toggle">
      <span class="widget-setting-label">{{
        t('widget.settings.autoHideRail')
      }}</span>
      <input
        v-model="autoHideRailValue"
        class="widget-checkbox"
        type="checkbox"
      />
    </label>
    <label class="widget-setting-toggle">
      <span class="widget-setting-label">{{
        t('widget.settings.showSteps')
      }}</span>
      <input v-model="showStepsValue" class="widget-checkbox" type="checkbox" />
    </label>
    <label v-if="quadrantAvailable" class="widget-setting-toggle">
      <span class="widget-setting-label">{{
        t('widget.settings.showQuadrants')
      }}</span>
      <input
        v-model="showQuadrantsValue"
        class="widget-checkbox"
        type="checkbox"
      />
    </label>
    <label class="widget-setting-toggle">
      <span class="widget-setting-label">{{
        t('widget.settings.focusRing')
      }}</span>
      <input
        v-model="showFocusRingValue"
        class="widget-checkbox"
        type="checkbox"
      />
    </label>
    <label class="widget-setting-toggle">
      <span class="widget-setting-label">{{
        t('widget.settings.focusAutoHide')
      }}</span>
      <input
        v-model="focusAutoHideValue"
        class="widget-checkbox"
        type="checkbox"
      />
    </label>
    <div class="widget-setting-divider" />
    <div class="widget-setting-row">
      <span class="widget-setting-label">{{
        t('widget.settings.focusMinutes')
      }}</span>
      <span class="widget-setting-value">{{
        t('common.minutes', { count: focusMinutes })
      }}</span>
    </div>
    <div class="widget-duration-row">
      <button
        v-for="minutes in FOCUS_MINUTES"
        :key="minutes"
        type="button"
        class="widget-duration"
        :class="{ 'is-active': focusMinutes === minutes }"
        :aria-pressed="focusMinutes === minutes"
        :title="t('common.minutes', { count: minutes })"
        @click="emit('update:focusMinutes', minutes)"
      >
        {{ minutes }}
      </button>
    </div>
  </WidgetDialog>
</template>

<style scoped>
.widget-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8);
  margin-bottom: var(--ld-space-8);
}

.widget-setting-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--ld-fs-micro);
  color: var(--wg-muted);
}

.widget-setting-value {
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--wg-text);
}

.widget-setting-divider {
  height: 1px;
  margin: var(--ld-space-12) 0;
  background-color: rgba(255, 255, 255, 0.12);
}

.widget-setting-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8);
  font-size: var(--ld-fs-micro);
  color: var(--wg-muted);
  cursor: pointer;
}

.widget-setting-toggle + .widget-setting-toggle {
  margin-top: var(--ld-space-10);
}

.widget-checkbox {
  position: relative;
  flex: none;
  width: 18px;
  height: 18px;
  margin: 0;
  background-color: transparent;
  border: 1.5px solid rgba(255, 255, 255, 0.55);
  border-radius: 0;
  cursor: pointer;
  appearance: none;
}

.widget-checkbox:checked {
  background-color: var(--wg-accent);
  border-color: var(--wg-accent);
}

.widget-checkbox:checked::after {
  content: '';
  position: absolute;
  top: 1px;
  left: 5px;
  width: 4px;
  height: 9px;
  border-right: 2px solid var(--wg-accent-ink);
  border-bottom: 2px solid var(--wg-accent-ink);
  transform: rotate(45deg);
}

.widget-duration-row {
  display: flex;
  gap: 6px;
}

.widget-duration {
  flex: 1;
  min-height: 26px;
  background-color: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 0;
  font-size: var(--ld-fs-micro);
  color: var(--wg-muted);
  cursor: pointer;
}

.widget-duration:hover {
  background-color: rgba(255, 255, 255, 0.12);
  color: var(--wg-text);
}

.widget-duration.is-active {
  background-color: var(--wg-accent);
  border-color: var(--wg-accent);
  color: var(--wg-accent-ink);
  font-weight: 700;
}

.widget-opacity {
  display: block;
  width: 100%;
  height: 18px;
  margin: 0;
  background: transparent;
  accent-color: var(--wg-accent);
  cursor: pointer;
  appearance: none;
}

.widget-opacity::-webkit-slider-runnable-track {
  height: 4px;
  background-color: rgba(255, 255, 255, 0.18);
  border-radius: 0;
}

.widget-opacity::-webkit-slider-thumb {
  width: 14px;
  height: 14px;
  margin-top: -5px;
  background-color: var(--wg-accent);
  border: 2px solid var(--wg-thumb-ring);
  border-radius: 0;
  appearance: none;
}
</style>
