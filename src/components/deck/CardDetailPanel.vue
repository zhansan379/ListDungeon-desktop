<script setup lang="ts">
import { computed, ref } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import MarkdownBody from '@/components/MarkdownBody.vue';
import FlashcardChoiceList from '@/components/FlashcardChoiceList.vue';
import { useI18n } from '@/i18n';
import { storage } from '@/platform/storage';
import type { CardWithState } from '@/data/services/deckService';
import { parseFlashcard } from '@/utils/flashcardMarkdown';
import { dueLabelOf, formatRating } from '@/utils/cardFormat';

/** 查看答案开关按本机偏好记忆，切到其他卡片时保持同样的展开/收起状态。 */
const ANSWER_OPEN_KEY = 'listdungeon.deckDetailAnswerOpen';

const props = defineProps<{
  item: CardWithState;
  chapterName?: string;
}>();

const { t } = useI18n();

const emit = defineEmits<{
  favorite: [];
  togglePool: [];
  edit: [];
  remove: [];
  close: [];
}>();

const preview = computed(() =>
  parseFlashcard(props.item.card.front, props.item.card.back),
);
const hasAnswer = computed(() => preview.value.answer.trim() !== '');
const canReveal = computed(() => hasAnswer.value || preview.value.isChoice);
const revealed = ref(storage.get(ANSWER_OPEN_KEY) === '1');

function toggleReveal(): void {
  revealed.value = !revealed.value;
  storage.set(ANSWER_OPEN_KEY, revealed.value ? '1' : '0');
}

const dueText = computed(() => dueLabelOf(props.item.state));
const ratingText = computed(() => formatRating(props.item.state.last_rating));
const chapterText = computed(
  () => props.chapterName || t('deck.ungroupedChapter'),
);

/** 双击卡片正文进入编辑；按钮、链接等交互元素上的双击不触发。 */
function onDoubleClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null;
  if (
    target?.closest(
      'button, a, input, textarea, select, [contenteditable="true"]',
    )
  ) {
    return;
  }
  emit('edit');
}
</script>

<template>
  <div class="card-detail">
    <header class="card-detail-head">
      <div class="card-meta">
        <span class="card-meta-item">{{ chapterText }}</span>
        <span>{{ dueText }}</span>
        <span>{{
          t('deck.card.reviewTimes', { count: item.state.review_count })
        }}</span>
        <span v-if="item.state.review_count > 0">{{
          t('deck.card.lastRating', { label: ratingText })
        }}</span>
        <span v-else>{{ t('deck.cardFormat.unreviewed') }}</span>
      </div>

      <div class="detail-buttons">
        <PixelButton size="sm" variant="ghost" @click="emit('favorite')">
          <PixelIcon
            name="star"
            :size="14"
            :tone="item.card.is_favorite === 1 ? 'warn' : 'muted'"
            aria-hidden="true"
          />
          {{
            item.card.is_favorite === 1
              ? t('deck.card.favorited')
              : t('deck.card.favorite')
          }}
        </PixelButton>
        <PixelButton size="sm" variant="ghost" @click="emit('togglePool')">
          {{
            item.state.in_study_pool === 1
              ? t('deck.preview.removeStudy')
              : t('deck.preview.addToStudy')
          }}
        </PixelButton>
        <PixelButton
          size="sm"
          variant="ghost"
          class="detail-danger"
          @click="emit('remove')"
        >
          {{ t('common.delete') }}
        </PixelButton>
        <button
          type="button"
          class="detail-close"
          :aria-label="t('deck.detail.close')"
          :title="t('deck.detail.close')"
          @click="emit('close')"
        >
          <PixelIcon name="close" :size="16" aria-hidden="true" />
        </button>
      </div>
    </header>

    <article
      class="card-sheet"
      :title="t('deck.card.dblclickEdit')"
      @dblclick="onDoubleClick"
    >
      <div class="card-block is-question">
        <div class="card-label">{{ t('deck.card.front') }}</div>
        <MarkdownBody :html="preview.questionHtml" />
      </div>

      <FlashcardChoiceList
        v-if="preview.isChoice"
        :choices="preview.choices"
        :revealed="revealed"
      />

      <div class="answer-bar">
        <PixelButton
          v-if="canReveal"
          size="sm"
          variant="ghost"
          :aria-expanded="revealed"
          aria-controls="card-answer"
          @click="toggleReveal"
        >
          {{
            revealed
              ? t('deck.preview.collapseAnswer')
              : t('deck.preview.viewAnswer')
          }}
        </PixelButton>
        <span v-else class="answer-empty">{{ t('deck.card.noAnswer') }}</span>
      </div>

      <div
        v-if="revealed && hasAnswer"
        id="card-answer"
        class="card-block is-answer"
      >
        <div class="card-label">{{ t('deck.card.back') }}</div>
        <MarkdownBody :html="preview.answerHtml" />
      </div>
    </article>
  </div>
</template>

<style scoped>
.card-detail {
  box-sizing: border-box;
  width: 100%;
  max-width: 900px;
  margin: 0 auto;
  padding: var(--ld-space-18) var(--ld-space-28) var(--ld-space-48);
}

/* 顶栏一行：左边记忆状态，右边操作；关闭固定在右上角，不参与换行。 */
.card-detail-head {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ld-space-8) var(--ld-space-16);
  padding-right: var(--ld-space-32);
  padding-bottom: var(--ld-space-12);
  border-bottom: var(--ld-stroke-w) solid var(--ld-line);
}

.card-meta {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px var(--ld-space-8);
  min-width: 0;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.card-meta > span + span::before {
  margin-right: 6px;
  color: var(--ld-line);
  content: '·';
}

.card-meta-item {
  font-weight: 700;
  color: var(--ld-accent-deep);
}

.detail-buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-left: auto;
}

.detail-danger {
  color: var(--ld-danger-text);
}

.detail-danger:hover {
  border-color: var(--ld-danger);
  color: var(--ld-danger-deep);
}

.detail-close {
  position: absolute;
  top: 0;
  right: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  margin-left: 0;
  padding: 0;
  background: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  color: var(--ld-muted);
  cursor: pointer;
}

.detail-close:hover {
  color: var(--ld-ink);
}

.detail-close :deep(.pxi) {
  background-color: currentColor;
}

/* 正反面收进一张阅读卡，宽面板下不会贴着左上角散开。 */
.card-sheet {
  margin-top: var(--ld-space-20);
  padding: var(--ld-space-24) var(--ld-space-28);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.card-block {
  margin-top: var(--ld-space-18);
}

.card-block.is-question {
  margin-top: 0;
}

.card-block.is-question :deep(.markdown-body) {
  font-size: var(--ld-fs-reading);
  line-height: 1.7;
}

.card-block.is-answer {
  margin-top: var(--ld-space-20);
  padding-top: var(--ld-space-16);
  border-top: var(--ld-stroke-w) dashed var(--ld-line);
}

.card-label {
  margin-bottom: 6px;
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

.answer-bar {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
  margin-top: var(--ld-space-18);
}

.answer-empty {
  font-size: var(--ld-fs-micro);
  color: var(--ld-faint);
}

@media (max-width: 1180px) {
  .card-detail {
    padding: var(--ld-space-14) var(--ld-space-18) var(--ld-space-40);
  }

  .card-sheet {
    padding: var(--ld-space-20);
  }
}
</style>
