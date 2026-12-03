<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import type { FocusMode } from '@/domain/focus';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    taskTitle?: string;
    initialMode?: FocusMode;
    initialMinutes?: number;
  }>(),
  {
    taskTitle: '自由专注',
    initialMode: 'countdown',
    initialMinutes: 25,
  },
);

const emit = defineEmits<{
  close: [];
  start: [payload: { mode: FocusMode; minutes: number }];
}>();

const PRESET_MINUTES = [25, 35, 45];

const mode = ref<FocusMode>('countdown');
const minutes = ref(25);
const customSelected = ref(false);
const customMinutes = ref(45);

const displayTitle = computed(() => props.taskTitle.trim() || '自由专注');

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return;
    mode.value = props.initialMode;
    minutes.value = PRESET_MINUTES.includes(props.initialMinutes)
      ? props.initialMinutes
      : 25;
    customSelected.value = false;
    customMinutes.value = Math.max(
      1,
      Math.min(180, props.initialMinutes || 45),
    );
  },
);

function chooseMinutes(value: number): void {
  customSelected.value = false;
  minutes.value = value;
}

function chooseCustom(): void {
  customSelected.value = true;
}

function start(): void {
  const value = customSelected.value
    ? Math.max(1, Math.min(180, Math.round(customMinutes.value || 45)))
    : minutes.value;
  emit('start', { mode: mode.value, minutes: value });
}
</script>

<template>
  <PixelModal :visible="visible" title="开始专注" @close="emit('close')">
    <div class="focus-setup">
      <div class="setup-task">{{ displayTitle }}</div>

      <div class="setup-label">计时方式</div>
      <div class="setup-modes">
        <button
          type="button"
          class="setup-mode"
          :class="{ 'is-active': mode === 'countdown' }"
          :aria-pressed="mode === 'countdown'"
          @click="mode = 'countdown'"
        >
          <span class="setup-mode-title">倒计时</span>
          <span class="setup-mode-sub">番茄钟</span>
        </button>
        <button
          type="button"
          class="setup-mode"
          :class="{ 'is-active': mode === 'stopwatch' }"
          :aria-pressed="mode === 'stopwatch'"
          @click="mode = 'stopwatch'"
        >
          <span class="setup-mode-title">正向计时</span>
          <span class="setup-mode-sub">记录实际用时</span>
        </button>
      </div>

      <template v-if="mode === 'countdown'">
        <div class="setup-label">时长</div>
        <div class="setup-minutes">
          <button
            v-for="value in PRESET_MINUTES"
            :key="value"
            type="button"
            class="setup-minute"
            :class="{ 'is-active': !customSelected && minutes === value }"
            @click="chooseMinutes(value)"
          >
            {{ value }}<span>分钟</span>
          </button>
          <button
            type="button"
            class="setup-minute is-custom"
            :class="{ 'is-active': customSelected }"
            @click="chooseCustom"
          >
            自定义
          </button>
        </div>

        <label v-if="customSelected" class="setup-custom">
          <span>分钟</span>
          <input
            v-model.number="customMinutes"
            type="number"
            min="1"
            max="180"
            class="setup-custom-input"
            aria-label="自定义专注分钟数"
          />
        </label>
      </template>

      <PixelButton block @click="start">
        {{ mode === 'countdown' ? '开始专注' : '开始正计时' }}
      </PixelButton>
    </div>
  </PixelModal>
</template>

<style scoped>
.focus-setup {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.setup-task {
  padding: 8px 10px;
  font-size: var(--ld-fs-caption);
  line-height: 1.5;
  color: var(--ld-text-soft);
  background-color: var(--ld-bg-alt);
  border-radius: var(--ld-radius);
  word-break: break-word;
}

.setup-label {
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  letter-spacing: 1px;
  color: var(--ld-muted);
}

.setup-modes,
.setup-minutes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.setup-mode {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 10px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.setup-mode.is-active {
  border-color: var(--ld-accent);
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.setup-mode-title {
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  color: var(--ld-ink);
}

.setup-mode-sub {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.setup-minute {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 3px;
  min-height: 42px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-number);
  font-weight: 700;
  color: var(--ld-ink);
  cursor: pointer;
}

.setup-minute span {
  font-size: var(--ld-fs-micro);
  font-weight: 400;
  color: var(--ld-muted);
}

.setup-minute.is-custom {
  font-size: var(--ld-fs-body-sm);
  font-weight: 600;
}

.setup-minute.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
}

.setup-minute.is-active span {
  color: var(--ld-on-accent);
}

.setup-custom {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
}

.setup-custom-input {
  width: 80px;
  height: 32px;
  padding: 0 8px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
}

.setup-custom-input:focus {
  border-color: var(--ld-accent);
  outline: none;
}
</style>
