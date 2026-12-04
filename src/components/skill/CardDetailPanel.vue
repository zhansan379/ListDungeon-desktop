<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import MarkdownBody from '@/components/MarkdownBody.vue';
import FlashcardChoiceList from '@/components/FlashcardChoiceList.vue';
import type { CardWithState } from '@/data/services/skillService';
import { parseFlashcard } from '@/utils/flashcardMarkdown';
import { dueLabelOf, formatRating } from '@/utils/cardFormat';

const props = defineProps<{
  item: CardWithState;
  chapterName?: string;
}>();

const emit = defineEmits<{
  favorite: [];
  togglePool: [];
  edit: [];
  remove: [];
}>();

const preview = computed(() =>
  parseFlashcard(props.item.card.front, props.item.card.back),
);
const hasAnswer = computed(() => preview.value.answer.trim() !== '');
const canReveal = computed(() => hasAnswer.value || preview.value.isChoice);
const revealed = ref(false);

const dueText = computed(() => dueLabelOf(props.item.state));
const ratingText = computed(() => formatRating(props.item.state.last_rating));
const chapterText = computed(() => props.chapterName || '未分章');

watch(
  () => props.item.card.id,
  () => {
    revealed.value = false;
  },
);
</script>

<template>
  <div class="card-detail">
    <div class="card-detail-head">
      <div class="detail-buttons">
        <PixelButton size="sm" variant="ghost" @click="emit('favorite')">
          <PixelIcon
            name="star"
            :size="14"
            :tone="item.card.is_favorite === 1 ? 'warn' : 'muted'"
            aria-hidden="true"
          />
          {{ item.card.is_favorite === 1 ? '已收藏' : '收藏' }}
        </PixelButton>
        <PixelButton size="sm" variant="ghost" @click="emit('togglePool')">
          {{ item.state.in_study_pool === 1 ? '移出学习' : '加入学习' }}
        </PixelButton>
        <PixelButton size="sm" @click="emit('edit')">编辑</PixelButton>
        <PixelButton
          size="sm"
          variant="ghost"
          class="detail-danger"
          @click="emit('remove')"
        >
          删除
        </PixelButton>
      </div>
    </div>

    <div class="card-meta">
      <span class="card-meta-item">{{ chapterText }}</span>
      <span>{{ dueText }}</span>
      <span>复习 {{ item.state.review_count }} 次</span>
      <span v-if="item.state.review_count > 0">上次 {{ ratingText }}</span>
      <span v-else>未复习</span>
    </div>

    <div class="card-block is-question">
      <div class="card-label">正面</div>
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
        @click="revealed = !revealed"
      >
        {{ revealed ? '收起答案' : '查看答案' }}
      </PixelButton>
      <span v-else class="answer-empty">这张卡还没有答案</span>
    </div>

    <div
      v-if="revealed && hasAnswer"
      id="card-answer"
      class="card-block is-answer"
    >
      <div class="card-label">背面</div>
      <MarkdownBody :html="preview.answerHtml" />
    </div>
  </div>
</template>

<style scoped>
.card-detail {
  padding: 24px 28px 48px;
}

.card-detail-head {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 14px;
  padding-bottom: 14px;
  border-bottom: var(--ld-stroke-w) solid var(--ld-stroke);
}

.detail-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}

.detail-danger {
  color: var(--ld-danger-text);
}

.detail-danger:hover {
  border-color: var(--ld-danger);
  color: var(--ld-danger-deep);
}

.card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  padding-top: 10px;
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

.card-block {
  margin-top: 18px;
}

.card-block.is-question {
  margin-top: 20px;
}

.card-block.is-answer {
  padding-top: 14px;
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
  gap: 10px;
  margin-top: 16px;
}

.answer-empty {
  font-size: var(--ld-fs-micro);
  color: var(--ld-faint);
}

@media (max-width: 1180px) {
  .card-detail {
    padding: 18px 18px 40px;
  }
}
</style>
