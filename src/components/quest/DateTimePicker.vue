<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import MiniCalendar from '@/components/quest/MiniCalendar.vue';
import TimeColumn from '@/components/quest/TimeColumn.vue';
import { localDate, localDateToEpochInZone } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import { useI18n } from '@/i18n';

const props = defineProps<{
  /** 打开时的初始时间；无效或已过期时由调用方给一个近期时间 */
  initial: number;
}>();

const emit = defineEmits<{
  confirm: [epoch: number];
  cancel: [];
}>();

const { t } = useI18n();
const zone = getTimeZone();
const HOURS = Array.from({ length: 24 }, (_, index) => index);
const MINUTES = Array.from({ length: 60 }, (_, index) => index);

const seed = computed(() =>
  Number.isFinite(props.initial) && props.initial > 0
    ? props.initial
    : Date.now(),
);

const date = ref(localDate(seed.value, zone));
const hour = ref(new Date(seed.value).getHours());
const minute = ref(new Date(seed.value).getMinutes());

watch(
  () => props.initial,
  (value) => {
    if (!Number.isFinite(value) || value <= 0) return;
    date.value = localDate(value, zone);
    hour.value = new Date(value).getHours();
    minute.value = new Date(value).getMinutes();
  },
);

function confirm(): void {
  emit(
    'confirm',
    localDateToEpochInZone(date.value, zone, hour.value, minute.value),
  );
}
</script>

<template>
  <div class="datetime-picker">
    <div class="datetime-body">
      <MiniCalendar :value="date" @pick="date = $event" />

      <div class="datetime-time">
        <TimeColumn
          v-model="hour"
          :values="HOURS"
          :label="t('quest.datetime.hour')"
        />
        <span class="datetime-colon">:</span>
        <TimeColumn
          v-model="minute"
          :values="MINUTES"
          :label="t('quest.datetime.minute')"
        />
      </div>
    </div>

    <div class="datetime-foot">
      <button type="button" class="datetime-btn" @click="emit('cancel')">
        {{ t('common.back') }}
      </button>
      <button type="button" class="datetime-btn is-primary" @click="confirm">
        {{ t('common.confirm') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.datetime-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--ld-space-8);
}

.datetime-body {
  display: flex;
  align-items: flex-start;
  gap: var(--ld-space-8);
}

.datetime-body > :first-child {
  flex: 1;
  min-width: 0;
}

.datetime-time {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
  padding-top: var(--ld-space-22);
}

.datetime-colon {
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  color: var(--ld-muted);
}

.datetime-foot {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--ld-line);
}

.datetime-btn {
  padding: 5px var(--ld-space-12);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.datetime-btn:hover {
  border-color: var(--ld-accent);
  color: var(--ld-ink);
}

.datetime-btn.is-primary {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
  font-weight: 700;
}
</style>
