<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import RecordingBars from './RecordingBars.vue';
import { useI18n } from '@/i18n';
import { confirmModal } from '@/platform/confirm';
import { aiCoachPrefs, saveAiCoachPrefs } from '@/platform/aiCoachPrefs';
import {
  clearRecordings,
  deleteRecording,
  exportRecording,
  getRecordingBlob,
  listRecordings,
  onRecordingsChanged,
  type RecordingMeta,
} from '@/platform/recordings';
import {
  analyzeWavLevel,
  type WavLevelProfile,
} from '@/domain/expression/audioLevel';
import { formatDateTime } from '@/ui/display';
import { messageOf } from '@/utils/error';

const props = defineProps<{
  cardId: string;
  latestOnly?: boolean;
  expanded?: boolean;
  allowClearAll?: boolean;
}>();
const { t } = useI18n();

const items = ref<RecordingMeta[]>([]);
const showAll = ref(false);
const playingId = ref('');
const profiles = reactive<Record<string, WavLevelProfile | null>>({});
const loadingIds = reactive<Record<string, boolean>>({});
const error = ref('');

let audio: HTMLAudioElement | null = null;
let objectUrl = '';
let unsubscribe: (() => void) | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

const ownItems = computed(() =>
  items.value.filter((item) => item.cardId === props.cardId),
);
const currentItems = computed(() =>
  props.latestOnly ? ownItems.value.slice(0, 1) : ownItems.value,
);
const visible = computed(() =>
  showAll.value ? items.value.slice(0, 20) : currentItems.value,
);
const count = computed(() =>
  showAll.value ? items.value.length : ownItems.value.length,
);

function scheduleRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void refresh();
  }, 40);
}

async function refresh(): Promise<void> {
  try {
    items.value = await listRecordings();
  } catch {
    items.value = [];
  }
}

async function analyzeVisible(): Promise<void> {
  let started = 0;
  for (const item of visible.value) {
    if (Object.prototype.hasOwnProperty.call(profiles, item.id)) continue;
    if (loadingIds[item.id]) continue;
    // 一次只解析少量，避免「全部」模式一口气读太多 WAV。
    if (started >= 12) break;
    started += 1;
    loadingIds[item.id] = true;
    try {
      const blob = await getRecordingBlob(item.id);
      if (!blob) {
        profiles[item.id] = null;
        continue;
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      profiles[item.id] = analyzeWavLevel(bytes);
    } catch {
      profiles[item.id] = null;
    } finally {
      loadingIds[item.id] = false;
    }
  }
}

watch(visible, () => {
  void analyzeVisible();
});

function stopPlayback(): void {
  audio?.pause();
  playingId.value = '';
}

async function togglePlay(item: RecordingMeta): Promise<void> {
  if (playingId.value === item.id) {
    stopPlayback();
    return;
  }
  error.value = '';
  try {
    const blob = await getRecordingBlob(item.id);
    if (!blob) {
      error.value = t('review.aiCoachRecordingLoadFailed');
      return;
    }
    if (!audio) {
      audio = new Audio();
      audio.onended = () => {
        playingId.value = '';
      };
    }
    audio.pause();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(blob);
    audio.src = objectUrl;
    playingId.value = item.id;
    await audio.play();
  } catch {
    playingId.value = '';
    error.value = t('review.aiCoachRecordingLoadFailed');
  }
}

async function doExport(item: RecordingMeta): Promise<void> {
  error.value = '';
  try {
    await exportRecording(item);
  } catch (errorValue) {
    error.value = t('review.aiCoachRecordingExportFailed', {
      error: messageOf(errorValue),
    });
  }
}

async function doDelete(item: RecordingMeta): Promise<void> {
  if (playingId.value === item.id) stopPlayback();
  delete profiles[item.id];
  await deleteRecording(item.id);
  scheduleRefresh();
}

async function clearAll(): Promise<void> {
  const ok = await confirmModal({
    title: t('review.aiCoachRecordingsClearTitle'),
    content: t('review.aiCoachRecordingsClearBody'),
    confirmText: t('review.aiCoachRecordingsClearConfirm'),
    danger: true,
  });
  if (!ok) return;
  stopPlayback();
  for (const key of Object.keys(profiles)) delete profiles[key];
  await clearRecordings();
  scheduleRefresh();
}

function toggleSave(): void {
  aiCoachPrefs.saveRecordings = !aiCoachPrefs.saveRecordings;
  saveAiCoachPrefs();
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function levelKey(db: number): string {
  if (db <= -40) return 'VeryQuiet';
  if (db <= -32) return 'Quiet';
  if (db <= -16) return 'Normal';
  if (db <= -9) return 'Loud';
  return 'VeryLoud';
}

function analysisOf(profile: WavLevelProfile | null | undefined): string {
  if (!profile) return '';
  const level = t(`review.aiCoachVolume${levelKey(profile.avgDb)}`);
  const silence = Math.round(profile.silenceRatio * 100);
  const summary =
    silence >= 5 ? t('review.aiCoachVolumeSummary', { level, silence }) : level;
  let tip = '';
  if (profile.peakDb >= -1) {
    tip = t('review.aiCoachVolumeTipPeak');
  } else if (profile.avgDb <= -32) {
    tip = t('review.aiCoachVolumeTipQuiet');
  } else if (profile.avgDb >= -9) {
    tip = t('review.aiCoachVolumeTipLoud');
  } else if (profile.silenceRatio >= 0.45) {
    tip = t('review.aiCoachVolumeTipSilence');
  }
  return tip ? `${summary} ${tip}` : summary;
}

onMounted(() => {
  unsubscribe = onRecordingsChanged(scheduleRefresh);
  void refresh();
});

onUnmounted(() => {
  unsubscribe?.();
  if (refreshTimer) clearTimeout(refreshTimer);
  stopPlayback();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
});
</script>

<template>
  <section class="recording-panel" :class="{ 'is-expanded': expanded }">
    <div class="recording-head">
      <span class="recording-title">
        {{ t('review.aiCoachRecordings') }}
        <span class="recording-count">{{ count }}</span>
      </span>
      <div class="recording-head-right">
        <button
          v-if="!latestOnly && items.length > currentItems.length"
          type="button"
          class="recording-link"
          @click="showAll = !showAll"
        >
          {{
            showAll
              ? t('review.aiCoachRecordingsOnly')
              : t('review.aiCoachRecordingsAll')
          }}
        </button>
        <button
          type="button"
          class="recording-save"
          role="switch"
          :aria-checked="aiCoachPrefs.saveRecordings"
          @click="toggleSave"
        >
          <span>{{ t('review.aiCoachSaveRecordings') }}</span>
          <span
            class="recording-switch"
            :class="{ 'is-on': aiCoachPrefs.saveRecordings }"
          >
            <span class="recording-switch-knob" />
          </span>
        </button>
      </div>
    </div>

    <p v-if="error" class="recording-error" role="alert">{{ error }}</p>

    <ul v-if="visible.length" class="recording-list">
      <li v-for="item in visible" :key="item.id" class="recording-item">
        <div class="recording-meta">
          <span v-if="showAll" class="recording-front">
            {{ item.cardFront }}
          </span>
          <span class="recording-date">
            {{ formatDateTime(item.createdAt) }} ·
            {{ formatDuration(item.durationMs) }}
          </span>
          <div class="recording-actions">
            <button
              type="button"
              class="recording-icon-btn"
              :aria-label="t('review.aiCoachRecordingExport')"
              :title="t('review.aiCoachRecordingExport')"
              @click="doExport(item)"
            >
              <PixelIcon name="download" :size="16" tone="muted" />
            </button>
            <button
              type="button"
              class="recording-icon-btn"
              :aria-label="t('review.aiCoachRecordingDelete')"
              :title="t('review.aiCoachRecordingDelete')"
              @click="doDelete(item)"
            >
              <PixelIcon name="trash" :size="16" tone="danger" />
            </button>
          </div>
        </div>
        <div class="recording-wave">
          <button
            type="button"
            class="recording-play"
            :aria-label="
              playingId === item.id
                ? t('review.aiCoachRecordingStop')
                : t('review.aiCoachRecordingPlay')
            "
            :title="
              playingId === item.id
                ? t('review.aiCoachRecordingStop')
                : t('review.aiCoachRecordingPlay')
            "
            @click="togglePlay(item)"
          >
            <PixelIcon
              :name="playingId === item.id ? 'stop' : 'play'"
              :size="16"
              tone="accent"
            />
          </button>
          <RecordingBars
            class="recording-wave-bars"
            :values="profiles[item.id]?.bars ?? []"
            :active="playingId === item.id"
            @click="togglePlay(item)"
          />
        </div>
        <p v-if="profiles[item.id]" class="recording-analysis">
          {{ analysisOf(profiles[item.id]) }}
        </p>
      </li>
    </ul>
    <p v-else-if="aiCoachPrefs.saveRecordings" class="recording-empty">
      {{ t('review.aiCoachRecordingsEmpty') }}
    </p>

    <button
      v-if="allowClearAll && items.length"
      type="button"
      class="recording-link recording-clear"
      @click="clearAll"
    >
      {{ t('review.aiCoachRecordingsClear') }}
    </button>
  </section>
</template>

<style scoped>
.recording-panel {
  margin-top: var(--ld-space-12);
  padding-top: var(--ld-space-10);
  border-top: 1px dashed var(--ld-line);
}

.recording-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8);
}

.recording-title {
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

.recording-count {
  margin-left: var(--ld-space-6);
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
}

.recording-head-right {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
}

.recording-link {
  padding: 0;
  background: none;
  border: none;
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-accent-dark);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.recording-save {
  display: flex;
  align-items: center;
  gap: var(--ld-space-6);
  padding: 0;
  background: none;
  border: none;
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
  cursor: pointer;
}

.recording-switch {
  position: relative;
  width: 34px;
  height: 18px;
  background-color: var(--ld-track);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: 999px;
  transition: background-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.recording-switch-knob {
  position: absolute;
  top: 50%;
  left: calc(3px - var(--ld-stroke-w));
  width: 12px;
  height: 12px;
  background-color: var(--ld-surface);
  border-radius: 999px;
  transform: translateY(-50%);
  transition: transform var(--ld-dur-move) var(--ld-ease-travel);
}

.recording-switch.is-on {
  background-color: var(--ld-accent);
}

.recording-switch.is-on .recording-switch-knob {
  transform: translate(16px, -50%);
}

.recording-list {
  max-height: 260px;
  margin: var(--ld-space-8) 0 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.recording-panel.is-expanded .recording-list {
  max-height: min(56vh, 560px);
}

.recording-item {
  padding: var(--ld-space-8) 0;
  border-bottom: 1px dashed var(--ld-line);
}

.recording-item:last-child {
  border-bottom: none;
}

.recording-wave {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
}

.recording-wave-bars {
  flex: 1;
  min-width: 0;
}

.recording-play {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  cursor: pointer;
}

.recording-meta {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--ld-space-8);
  min-width: 0;
  margin-bottom: var(--ld-space-6);
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.recording-front {
  flex: 1 1 120px;
  min-width: 0;
  overflow: hidden;
  color: var(--ld-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recording-date {
  flex: none;
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.recording-analysis {
  margin: var(--ld-space-6) 0 0;
  font-size: var(--ld-fs-caption);
  line-height: 1.5;
  color: var(--ld-muted);
}

.recording-actions {
  display: flex;
  flex: none;
  gap: var(--ld-space-8);
}

.recording-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  background: transparent;
  border: none;
  cursor: pointer;
}

.recording-icon-btn:hover {
  background-color: var(--ld-track);
}

.recording-error,
.recording-empty {
  margin: var(--ld-space-8) 0 0;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.recording-error {
  color: var(--ld-danger-deep);
}

.recording-clear {
  display: block;
  margin-top: var(--ld-space-8);
}
</style>
