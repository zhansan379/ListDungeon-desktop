<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import RecordingList from './RecordingList.vue';
import { useI18n, currentLocale } from '@/i18n';
import {
  acknowledgeAiCoachAudioNotice,
  aiCoachAudioNoticeAcknowledged,
  aiCoachConfigured,
  aiCoachPrefs,
} from '@/platform/aiCoachPrefs';
import { hasQuota, recordAsrUsage } from '@/platform/aiUsage';
import { confirmModal } from '@/platform/confirm';
import { aiCorrectTranscript, aiTranscribe } from '@/platform/aiClient';
import {
  aiTranscribeLocal,
  ensureAsrStream,
  getAsrModelStatus,
  getAsrStreamStatus,
  resetAsrStream,
  touchAsrStream,
} from '@/platform/asr';
import { bytesToBase64, encodeWav, StreamResampler } from '@/platform/wav';
import { saveRecording } from '@/platform/recordings';
import { useCoachStore } from '@/stores/coach';
import { messageOf } from '@/utils/error';

const MAX_RECORD_SECONDS = 120;
const SILENCE_STOP_MS = 6000;
const SPEECH_RMS = 0.008;

const props = defineProps<{
  cardId: string;
  question: string;
  reference: string;
}>();

const emit = defineEmits<{
  reveal: [];
  close: [];
}>();

const { t } = useI18n();
const coach = useCoachStore();

const inputEl = ref<HTMLTextAreaElement | null>(null);
const draft = computed({
  get: () => coach.draftOf(props.cardId),
  set: (value: string) => coach.setDraft(props.cardId, value),
});
const answer = computed(() => coach.draftOf(props.cardId).trim());

const recording = ref(false);
const transcribing = ref(false);
const seconds = ref(0);
const level = ref(0);
const voiceError = ref('');
const localInstalled = ref(true);
const streamInstalled = ref(true);
const streamText = ref('');
const streamLead = ref('');
const streamDelta = ref('');
const streamStarting = ref(false);
const lastVoice = ref<{ start: number; text: string } | null>(null);
const correcting = computed({
  get: () => coach.correcting,
  set: (value: boolean) => coach.setCorrecting(value),
});

const isStreaming = computed(() => aiCoachPrefs.asrProvider === 'local-stream');

/** 云端只支持 DeepSeek ASR；本地模式与端点无关。 */
const voiceSupported = computed(
  () =>
    aiCoachPrefs.asrProvider === 'local' ||
    aiCoachPrefs.asrProvider === 'local-stream' ||
    aiCoachPrefs.endpoint.includes('deepseek.com'),
);

let mediaStream: MediaStream | null = null;
let audioContext: AudioContext | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let processor: ScriptProcessorNode | null = null;
let chunks: Float32Array[] = [];
let sourceRate = 48000;
let timer: ReturnType<typeof setInterval> | null = null;
let socket: WebSocket | null = null;
let resampler: StreamResampler | null = null;
let streamDone: (() => void) | null = null;
let speechSeen = false;
let silenceMs = 0;
let recordingStartedAt = 0;
let unmounted = false;

const formattedSeconds = computed(() => {
  const minutes = Math.floor(seconds.value / 60);
  const rest = seconds.value % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
});

onMounted(() => {
  void nextTick(() => inputEl.value?.focus());
  if (aiCoachPrefs.asrProvider === 'local') {
    void getAsrModelStatus()
      .then((status) => {
        localInstalled.value = status.installed;
      })
      .catch(() => {
        localInstalled.value = false;
      });
  } else if (aiCoachPrefs.asrProvider === 'local-stream') {
    void getAsrStreamStatus()
      .then((status) => {
        streamInstalled.value = status.installed;
        if (status.installed) {
          streamStarting.value = true;
          void ensureAsrStream()
            .catch(() => undefined)
            .finally(() => {
              streamStarting.value = false;
            });
        }
      })
      .catch(() => {
        streamInstalled.value = false;
      });
  }
});

onUnmounted(() => {
  unmounted = true;
  cleanupAudio();
  closeStream();
  coach.flush();
});

function cleanupAudio(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (processor) {
    processor.onaudioprocess = null;
    processor.disconnect();
    processor = null;
  }
  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
  if (audioContext) {
    void audioContext.close();
    audioContext = null;
  }
  level.value = 0;
}

async function startRecording(): Promise<void> {
  if (
    recording.value ||
    transcribing.value ||
    streamStarting.value ||
    correcting.value
  )
    return;
  voiceError.value = '';
  if (aiCoachPrefs.asrProvider === 'local' && !localInstalled.value) {
    voiceError.value = t('review.aiCoachErrLocalMissing');
    return;
  }
  if (aiCoachPrefs.asrProvider === 'local-stream' && !streamInstalled.value) {
    voiceError.value = t('review.aiCoachErrStreamMissing');
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    voiceError.value = t('review.aiCoachMicUnsupported');
    return;
  }

  if (aiCoachPrefs.asrProvider === 'cloud') {
    if (!aiCoachAudioNoticeAcknowledged()) {
      const ok = await confirmModal({
        title: t('review.aiCoachCloudAudioTitle'),
        content: t('review.aiCoachCloudAudioBody'),
        confirmText: t('review.aiCoachCloudAudioConfirm'),
      });
      if (!ok) return;
      acknowledgeAiCoachAudioNotice();
    }
    if (!hasQuota()) {
      voiceError.value = t('review.aiCoachErrDailyCap');
      return;
    }
  }

  const streaming = isStreaming.value;
  if (streaming) {
    streamStarting.value = true;
    try {
      await openStream();
    } catch (error) {
      closeStream();
      void resetAsrStream();
      voiceError.value = messageOf(error);
      streamStarting.value = false;
      return;
    }
    streamStarting.value = false;
  }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioContext = new AudioContext();
    await audioContext.resume();
    sourceRate = audioContext.sampleRate;
    sourceNode = audioContext.createMediaStreamSource(mediaStream);
    processor = audioContext.createScriptProcessor(4096, 1, 1);
    chunks = [];
    speechSeen = false;
    silenceMs = 0;
    resampler = streaming ? new StreamResampler(sourceRate) : null;

    processor.onaudioprocess = (event) => {
      if (!recording.value) return;
      const data = event.inputBuffer.getChannelData(0);
      if (streaming) {
        const pcm = resampler?.push(data) ?? data;
        if (pcm.length > 0 && socket?.readyState === WebSocket.OPEN) {
          const copy = pcm.slice();
          socket.send(copy.buffer);
        }
        if (aiCoachPrefs.saveRecordings) {
          chunks.push(new Float32Array(data));
        }
      } else {
        chunks.push(new Float32Array(data));
      }
      let sum = 0;
      let count = 0;
      for (let index = 0; index < data.length; index += 8) {
        sum += data[index] * data[index];
        count += 1;
      }
      const rms = Math.sqrt(sum / Math.max(1, count));
      level.value = Math.min(1, rms * 8);

      if (rms >= SPEECH_RMS) {
        speechSeen = true;
        silenceMs = 0;
      } else if (speechSeen) {
        silenceMs += (data.length / sourceRate) * 1000;
        if (silenceMs >= SILENCE_STOP_MS) {
          void stopRecording();
        }
      }
    };

    // 接到 0 增益节点，避免把麦克风声音回放到扬声器。
    const mute = audioContext.createGain();
    mute.gain.value = 0;
    sourceNode.connect(processor);
    processor.connect(mute);
    mute.connect(audioContext.destination);

    recording.value = true;
    recordingStartedAt = Date.now();
    seconds.value = 0;
    timer = setInterval(() => {
      seconds.value += 1;
      if (seconds.value >= MAX_RECORD_SECONDS) void stopRecording();
    }, 1000);
  } catch {
    cleanupAudio();
    if (streaming) closeStream();
    voiceError.value = t('review.aiCoachMicDenied');
  }
}

async function stopRecording(): Promise<void> {
  if (!recording.value) return;
  recording.value = false;

  if (isStreaming.value) {
    const captured = chunks;
    const rate = sourceRate;
    const durationMs = Math.max(0, Date.now() - recordingStartedAt);
    chunks = [];
    cleanupAudio();
    persistRecording(captured, rate);
    transcribing.value = true;
    try {
      const text = await finishStream();
      if (text) {
        recordAsrUsage({ durationMs, provider: 'local-stream' });
        appendDraft(text, 'local-stream');
      } else {
        voiceError.value = t('review.aiCoachVoiceEmpty');
      }
    } catch (error) {
      voiceError.value = messageOf(error);
    } finally {
      transcribing.value = false;
      void nextTick(() => inputEl.value?.focus());
    }
    return;
  }

  const captured = chunks;
  const rate = sourceRate;
  chunks = [];
  cleanupAudio();

  const sampleCount = captured.reduce((sum, chunk) => sum + chunk.length, 0);
  if (sampleCount < rate * 0.3) {
    voiceError.value = t('review.aiCoachVoiceEmpty');
    return;
  }

  persistRecording(captured, rate);

  const wav = encodeWav(captured, rate);
  if (wav.length === 0) return;

  transcribing.value = true;
  try {
    const wavBase64 = bytesToBase64(wav);
    const local = aiCoachPrefs.asrProvider === 'local';
    if (!local && !hasQuota()) {
      voiceError.value = t('review.aiCoachErrDailyCap');
      return;
    }
    const text = local
      ? await aiTranscribeLocal(wavBase64)
      : await aiTranscribe(
          aiCoachPrefs.endpoint,
          aiCoachPrefs.apiKey,
          wavBase64,
        );
    if (text) {
      recordAsrUsage({
        durationMs: (sampleCount / rate) * 1000,
        provider: local ? 'local' : 'cloud',
      });
      appendDraft(text, local ? 'local' : 'cloud');
    } else {
      voiceError.value = t('review.aiCoachVoiceEmpty');
    }
  } catch (error) {
    voiceError.value = messageOf(error);
  } finally {
    transcribing.value = false;
    void nextTick(() => inputEl.value?.focus());
  }
}

function appendDraft(text: string, source: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const existing = draft.value;
  const separator = existing.trim() ? '\n' : '';
  const start = existing.length + separator.length;
  draft.value = `${existing}${separator}${trimmed}`;
  coach.markDraftSource(props.cardId, source);
  lastVoice.value = { start, text: trimmed };
  // 语音转写后直接自动校对，不再让用户点按钮。
  if (aiCoachConfigured.value && hasQuota()) void correctTranscript();
}

function persistRecording(captured: Float32Array[], rate: number): void {
  if (!aiCoachPrefs.saveRecordings || captured.length === 0) return;
  const sampleCount = captured.reduce((sum, chunk) => sum + chunk.length, 0);
  if (sampleCount < rate * 0.3) return;
  const wav = encodeWav(captured, rate);
  if (wav.length <= 44) return;
  const buffer = wav.buffer.slice(
    wav.byteOffset,
    wav.byteOffset + wav.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([buffer], { type: 'audio/wav' });
  void saveRecording({
    cardId: props.cardId,
    cardFront: props.question,
    durationMs: (sampleCount / rate) * 1000,
    blob,
  });
}

async function correctTranscript(): Promise<void> {
  const segment = lastVoice.value;
  if (!segment || correcting.value) return;
  const current = draft.value;
  if (
    current.slice(segment.start, segment.start + segment.text.length) !==
    segment.text
  ) {
    voiceError.value = t('review.aiCoachCorrectStale');
    return;
  }
  if (!aiCoachConfigured.value) {
    voiceError.value = t('review.aiCoachNotConfigured');
    return;
  }

  correcting.value = true;
  voiceError.value = '';
  try {
    const corrected = await aiCorrectTranscript({
      endpoint: aiCoachPrefs.endpoint,
      model: aiCoachPrefs.model,
      apiKey: aiCoachPrefs.apiKey,
      question: props.question,
      reference: props.reference,
      transcript: segment.text,
      language: currentLocale() === 'en-US' ? 'en' : 'zh',
    });
    if (unmounted) return;
    const nextText = corrected.trim();
    if (!nextText) {
      voiceError.value = t('review.aiCoachVoiceEmpty');
      return;
    }
    const latest = draft.value;
    if (
      latest.slice(segment.start, segment.start + segment.text.length) !==
      segment.text
    ) {
      voiceError.value = t('review.aiCoachCorrectStale');
      return;
    }
    draft.value =
      latest.slice(0, segment.start) +
      nextText +
      latest.slice(segment.start + segment.text.length);
    lastVoice.value = { start: segment.start, text: nextText };
  } catch (error) {
    if (unmounted) return;
    voiceError.value = messageOf(error);
  } finally {
    correcting.value = false;
  }
}

async function openStream(): Promise<void> {
  const port = await ensureAsrStream();
  closeStream();
  streamText.value = '';
  streamLead.value = '';
  streamDelta.value = '';
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.binaryType = 'arraybuffer';
    socket = ws;
    ws.onopen = () => {
      touchAsrStream();
      resolve();
    };
    ws.onerror = () => {
      void resetAsrStream();
      reject(new Error(t('review.aiCoachErrStreamFailed')));
    };
    ws.onclose = () => {
      streamDone?.();
      streamDone = null;
    };
    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      if (event.data === 'Done!') {
        streamDone?.();
        streamDone = null;
        return;
      }
      try {
        const data = JSON.parse(event.data);
        if (typeof data.text === 'string') {
          const prev = streamText.value;
          if (data.text.startsWith(prev)) {
            streamLead.value = prev;
            streamDelta.value = data.text.slice(prev.length);
          } else {
            streamLead.value = '';
            streamDelta.value = data.text;
          }
          streamText.value = data.text;
        }
      } catch {
        // 忽略非 JSON 消息
      }
    };
  });
}

function closeStream(): void {
  if (socket) {
    socket.onopen = null;
    socket.onerror = null;
    socket.onmessage = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // 忽略关闭异常
    }
    socket = null;
  }
  streamDone = null;
}

async function finishStream(): Promise<string> {
  if (!socket) return streamText.value.trim();
  await new Promise<void>((resolve) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout>;
    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve();
    };
    timeout = setTimeout(settle, 5000);
    streamDone = settle;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send('Done');
    } else {
      settle();
    }
  });
  const text = streamText.value.trim();
  streamText.value = '';
  streamLead.value = '';
  streamDelta.value = '';
  closeStream();
  touchAsrStream();
  return text;
}

function toggleRecording(): void {
  if (transcribing.value || streamStarting.value || correcting.value) return;
  if (recording.value) {
    void stopRecording();
  } else {
    void startRecording();
  }
}

defineExpose({ toggleRecording });

function revealNow(): void {
  if (
    answer.value === '' ||
    recording.value ||
    transcribing.value ||
    streamStarting.value ||
    correcting.value
  ) {
    return;
  }
  coach.flush();
  emit('reveal');
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key.toLowerCase() === 'm' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    event.stopPropagation();
    toggleRecording();
    return;
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    revealNow();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    emit('close');
  }
}
</script>

<template>
  <section class="coach-input-panel">
    <div class="coach-input-head">
      <span class="coach-kicker">{{ t('review.aiCoachAnswer') }}</span>
      <div class="coach-input-tools">
        <PixelButton
          v-if="voiceSupported"
          size="sm"
          :variant="recording ? 'danger' : 'ghost'"
          :disabled="transcribing || streamStarting || correcting"
          @click="toggleRecording"
        >
          {{
            streamStarting
              ? t('review.aiCoachPreparing')
              : recording
                ? t('review.aiCoachStop')
                : t('review.aiCoachRecord')
          }}
        </PixelButton>
        <button type="button" class="coach-link" @click="emit('close')">
          {{ t('review.aiCoachCollapse') }}
        </button>
      </div>
    </div>

    <textarea
      ref="inputEl"
      v-model="draft"
      class="coach-textarea"
      maxlength="4000"
      :aria-label="t('review.aiCoachYourAnswer')"
      :placeholder="t('review.aiCoachPlaceholder')"
      @keydown="onKeydown"
    />

    <div
      v-if="recording || transcribing || streamStarting || correcting"
      class="coach-voice-status"
    >
      <span v-if="streamStarting" class="coach-voice-time">
        {{ t('review.aiCoachPreparing') }}
      </span>
      <span v-else-if="recording" class="coach-voice-time">
        {{ formattedSeconds }}
      </span>
      <span v-else-if="correcting">
        {{ t('review.aiCoachCorrecting') }}
      </span>
      <span v-else>{{ t('review.aiCoachTranscribing') }}</span>
      <div v-if="recording" class="coach-level">
        <div
          class="coach-level-fill"
          :style="{ width: `${Math.round(level * 100)}%` }"
        />
      </div>
    </div>

    <div
      v-if="isStreaming && streamText && (recording || transcribing)"
      class="coach-stream-preview"
    >
      {{ streamLead }}<mark class="coach-stream-delta">{{ streamDelta }}</mark>
    </div>

    <div v-if="voiceError" class="coach-voice-error" role="alert">
      {{ voiceError }}
    </div>

    <RecordingList :card-id="cardId" latest-only />

    <div class="coach-input-foot">
      <PixelButton
        size="sm"
        :disabled="answer === '' || recording || transcribing || correcting"
        @click="revealNow"
      >
        {{ t('review.aiCoachReveal') }}
      </PixelButton>
    </div>
  </section>
</template>

<style scoped>
.coach-input-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: var(--ld-space-14) var(--ld-space-16);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light);
  text-align: left;
}

.coach-input-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--ld-space-8);
}

.coach-input-tools {
  display: flex;
  align-items: baseline;
  gap: var(--ld-space-10);
}

.coach-kicker {
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

.coach-link {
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

.coach-link:disabled {
  color: var(--ld-faint);
  cursor: default;
}

.coach-textarea {
  flex: 1;
  min-height: 180px;
  margin-top: var(--ld-space-10);
  padding: var(--ld-space-10);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.7;
  color: var(--ld-ink);
  resize: none;
}

.coach-textarea::placeholder {
  color: var(--ld-faint);
}

.coach-voice-status {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
  margin-top: var(--ld-space-10);
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.coach-voice-time {
  font-variant-numeric: tabular-nums;
}

.coach-level {
  flex: 1;
  height: 6px;
  overflow: hidden;
  background-color: var(--ld-track);
}

.coach-level-fill {
  height: 100%;
  background-color: var(--ld-accent);
  transition: width 80ms linear;
}

.coach-voice-error {
  margin-top: var(--ld-space-8);
  font-size: var(--ld-fs-caption);
  line-height: 1.5;
  color: var(--ld-danger-deep);
}

.coach-stream-preview {
  max-height: 120px;
  margin-top: var(--ld-space-8);
  padding: var(--ld-space-8) var(--ld-space-10);
  overflow-y: auto;
  background-color: var(--ld-panel);
  border: 1px dashed var(--ld-line);
  font-size: var(--ld-fs-body-sm);
  line-height: 1.6;
  color: var(--ld-ink);
  white-space: pre-wrap;
}

.coach-stream-delta {
  background-color: var(--ld-accent-soft);
  color: var(--ld-ink);
}

.coach-input-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--ld-space-10);
  margin-top: var(--ld-space-10);
}

.coach-input-foot .coach-link {
  margin-right: auto;
}

@media (max-height: 760px) {
  .coach-input-panel {
    padding: var(--ld-space-10) var(--ld-space-12);
  }

  .coach-textarea {
    min-height: 120px;
  }
}
</style>
