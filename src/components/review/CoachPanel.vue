<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from '@/i18n';
import { aiCoachConfigured } from '@/platform/aiCoachPrefs';
import { copyText } from '@/platform/clipboard';
import { useCoachStore } from '@/stores/coach';
import {
  countAnswerMarks,
  markAnswer,
  type AnswerMarkKind,
  type AnswerSegment,
} from '@/domain/expression/answerMarks';
import RecordingList from './RecordingList.vue';

const props = defineProps<{
  cardId: string;
  question: string;
  reference: string;
}>();

const emit = defineEmits<{ retry: [] }>();

const { t } = useI18n();
const router = useRouter();
const coach = useCoachStore();

const state = computed(() => coach.stateOf(props.cardId));
const analysis = computed(() => state.value.analysis);
const answer = computed(() => coach.draftOf(props.cardId).trim());
const answerSegments = computed(() => markAnswer(answer.value));
const markCounts = computed(() => countAnswerMarks(answerSegments.value));

const MARK_META: Record<
  AnswerMarkKind,
  { name: string; hint: string; short: string }
> = {
  filler: {
    name: 'review.aiCoachMarkFiller',
    hint: 'review.aiCoachMarkFillerHint',
    short: 'review.aiCoachMarkFillerShort',
  },
  hedge: {
    name: 'review.aiCoachMarkHedge',
    hint: 'review.aiCoachMarkHedgeHint',
    short: 'review.aiCoachMarkHedgeShort',
  },
  vague: {
    name: 'review.aiCoachMarkVague',
    hint: 'review.aiCoachMarkVagueHint',
    short: 'review.aiCoachMarkVagueShort',
  },
  strong: {
    name: 'review.aiCoachMarkStrong',
    hint: 'review.aiCoachMarkStrongHint',
    short: 'review.aiCoachMarkStrongShort',
  },
};

function markTitle(segment: AnswerSegment): string {
  if (!segment.kind) return '';
  if (segment.kind === 'vague' && segment.alternatives?.length) {
    return t('review.aiCoachMarkVagueTitle', {
      words: segment.alternatives.slice(0, 3).join(' / '),
    });
  }
  const meta = MARK_META[segment.kind];
  return `${t(meta.name)}：${t(meta.hint)}`;
}

const legendItems = computed(() => {
  const items: Array<{
    kind: AnswerMarkKind;
    label: string;
    title: string;
    count: number;
  }> = [];
  for (const kind of ['filler', 'hedge', 'vague', 'strong'] as const) {
    const count = markCounts.value[kind];
    if (count === 0) continue;
    const meta = MARK_META[kind];
    items.push({
      kind,
      label: t(meta.short),
      title: `${t(meta.name)}：${t(meta.hint)}`,
      count,
    });
  }
  return items;
});

const answerEl = ref<HTMLElement | null>(null);
const answerOpen = ref(false);
const answerOverflow = ref(false);
const copyState = ref<'' | 'ok' | 'fail'>('');
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const copyLabel = computed(() => {
  if (copyState.value === 'ok') return t('review.aiCoachCopied');
  if (copyState.value === 'fail') return t('review.aiCoachCopyFailed');
  return t('review.aiCoachCopy');
});

async function copyRewrite(): Promise<void> {
  const text = analysis.value?.rewrite ?? '';
  if (!text) return;
  const ok = await copyText(text);
  copyState.value = ok ? 'ok' : 'fail';
  if (copyTimer) clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copyState.value = '';
  }, 2000);
}

defineExpose({ copyRewrite });

function measureAnswer(): void {
  const el = answerEl.value;
  if (!el) return;
  answerOverflow.value = el.scrollHeight > el.clientHeight + 1;
}

onMounted(() => {
  void nextTick(measureAnswer);
  if (!aiCoachConfigured.value) return;
  void coach.analyze(props.cardId, props.question, props.reference);
});

onUnmounted(() => {
  coach.flush();
  coach.cancel();
  if (copyTimer) clearTimeout(copyTimer);
});

function retry(): void {
  void coach.analyze(props.cardId, props.question, props.reference, {
    force: true,
  });
}

function goSettings(): void {
  void router.push('/settings');
}
</script>

<template>
  <section class="coach-panel" aria-live="polite">
    <div v-if="answer" class="coach-answer-block">
      <div class="coach-answer-head">
        <span class="coach-kicker">{{ t('review.aiCoachYourAnswer') }}</span>
        <button
          v-if="answerOverflow"
          type="button"
          class="coach-link"
          @click="answerOpen = !answerOpen"
        >
          {{
            answerOpen ? t('review.aiCoachCollapse') : t('review.aiCoachExpand')
          }}
        </button>
      </div>
      <p ref="answerEl" class="coach-answer" :class="{ 'is-open': answerOpen }">
        <template v-for="(segment, index) in answerSegments" :key="index">
          <span
            v-if="segment.kind"
            class="coach-mark"
            :class="`is-${segment.kind}`"
            :title="markTitle(segment)"
            >{{ segment.text }}</span
          >
          <template v-else>{{ segment.text }}</template>
        </template>
      </p>
      <div v-if="legendItems.length" class="coach-legend">
        <span
          v-for="item in legendItems"
          :key="item.kind"
          class="coach-legend-item coach-mark"
          :class="`is-${item.kind}`"
          :title="item.title"
        >
          {{ item.label }} {{ item.count }}
        </span>
      </div>
    </div>

    <div v-if="!aiCoachConfigured" class="coach-note">
      <span>{{ t('review.aiCoachNotConfigured') }}</span>
      <button type="button" class="coach-link" @click="goSettings">
        {{ t('review.aiCoachConfigure') }}
      </button>
    </div>

    <div v-else-if="state.status === 'loading'" class="coach-skeleton">
      <div class="coach-skel is-wide" />
      <div class="coach-skel" />
      <div class="coach-skel is-short" />
    </div>

    <div v-else-if="state.status === 'error'" class="coach-error" role="alert">
      <span>{{ state.error }}</span>
      <button type="button" class="coach-link" @click="retry">
        {{ t('review.aiCoachRetry') }}
      </button>
    </div>

    <template v-else-if="analysis">
      <div v-if="analysis.verdict.line" class="coach-verdict-row">
        <p class="coach-verdict" :class="`is-${analysis.verdict.tone}`">
          {{ analysis.verdict.line }}
        </p>
        <button type="button" class="coach-link" @click="emit('retry')">
          {{ t('review.aiCoachAgain') }}
        </button>
      </div>

      <div v-if="analysis.rewrite" class="coach-block">
        <div class="coach-block-head">
          <div class="coach-block-title">
            {{ t('review.aiCoachRewriteTitle') }}
          </div>
          <button type="button" class="coach-link" @click="copyRewrite">
            {{ copyLabel }}
          </button>
        </div>
        <p class="coach-rewrite">{{ analysis.rewrite }}</p>
      </div>
    </template>

    <RecordingList :card-id="cardId" latest-only />
  </section>
</template>

<style scoped>
.coach-panel {
  min-height: 0;
  padding: var(--ld-space-14) var(--ld-space-16);
  overflow-y: auto;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light);
  text-align: left;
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

.coach-answer-block {
  margin-bottom: var(--ld-space-12);
  padding-bottom: var(--ld-space-10);
  border-bottom: 1px dashed var(--ld-line);
}

.coach-answer-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--ld-space-8);
}

.coach-kicker {
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

.coach-answer {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  margin: var(--ld-space-6) 0 0;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.6;
  color: var(--ld-ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.coach-answer.is-open {
  display: block;
  overflow: visible;
}

.coach-mark {
  border-radius: 2px;
}

.coach-mark.is-filler {
  color: var(--ld-danger-text);
  text-decoration: underline wavy;
  text-underline-offset: 3px;
}

.coach-mark.is-hedge {
  color: #b26a00;
}

.coach-mark.is-vague {
  color: #8a6d00;
  border-bottom: 2px dashed currentColor;
}

.coach-mark.is-strong {
  color: var(--ld-success);
  background-color: rgba(93, 115, 85, 0.14);
}

.coach-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ld-space-10);
  margin-top: var(--ld-space-8);
  font-size: var(--ld-fs-micro);
  line-height: 1.4;
}

.coach-legend-item {
  cursor: default;
  font-variant-numeric: tabular-nums;
}

@media (max-height: 760px) {
  .coach-panel {
    padding: var(--ld-space-10) var(--ld-space-12);
  }
}

.coach-note {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.coach-skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--ld-space-8);
}

.coach-skel {
  width: 72%;
  height: 10px;
  background-color: var(--ld-track);
}

.coach-skel.is-wide {
  width: 92%;
}

.coach-skel.is-short {
  width: 48%;
}

.coach-error {
  display: flex;
  align-items: baseline;
  gap: var(--ld-space-10);
  font-size: var(--ld-fs-caption);
  line-height: 1.5;
  color: var(--ld-danger-deep);
}

.coach-verdict-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--ld-space-10);
}

.coach-verdict {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--ld-fs-body);
  line-height: 1.55;
  color: var(--ld-ink);
}

.coach-verdict.is-good {
  color: var(--ld-success);
}

.coach-verdict.is-partial {
  color: var(--ld-warn-deep);
}

.coach-verdict.is-weak {
  color: var(--ld-danger-deep);
}

.coach-block {
  margin-top: var(--ld-space-12);
  padding-top: var(--ld-space-10);
  border-top: 1px dashed var(--ld-line);
}

.coach-block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--ld-space-8);
  margin-bottom: var(--ld-space-6);
}

.coach-block-head .coach-block-title {
  margin-bottom: 0;
}

.coach-block-title {
  margin-bottom: var(--ld-space-6);
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

.coach-rewrite {
  margin: 0;
  padding: var(--ld-space-10) var(--ld-space-12);
  background-color: var(--ld-panel);
  border-left: 3px solid var(--ld-accent);
  font-size: var(--ld-fs-body-sm);
  line-height: 1.7;
  color: var(--ld-ink);
  white-space: pre-wrap;
}
</style>
