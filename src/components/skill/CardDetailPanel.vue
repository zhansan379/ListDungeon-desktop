<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import MarkdownBody from '@/components/MarkdownBody.vue';
import type { CardWithState } from '@/data/services/skillService';
import { dueLabelOf, formatRating } from '@/utils/cardFormat';
import { parseFlashcard } from '@/utils/flashcardMarkdown';

const props = defineProps<{
  item: CardWithState;
  chapterName: string;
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
const revealed = ref(false);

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
      <div>
        <div class="page-eyebrow">CARD</div>
        <div class="card-detail-chips">
          <span class="chip">{{ dueLabelOf(item.state) }}</span>
          <span v-if="item.state.review_count > 0" class="chip">
            复习 {{ item.state.review_count }} 次
          </span>
          <span v-if="item.state.last_rating" class="chip">
            上次 {{ formatRating(item.state.last_rating) }}
          </span>
          <span v-if="chapterName" class="chip is-accent">{{
            chapterName
          }}</span>
          <span v-if="item.state.in_study_pool !== 1" class="chip is-warn">
            未在学习卡池
          </span>
        </div>
      </div>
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
        <PixelButton size="sm" variant="danger" @click="emit('remove')">
          删除
        </PixelButton>
      </div>
    </div>

    <div class="card-block is-question">
      <div class="card-label">正面</div>
      <MarkdownBody :html="preview.questionHtml" />
    </div>

    <div class="answer-bar">
      <PixelButton
        v-if="hasAnswer"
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
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding-bottom: 14px;
  border-bottom: var(--ld-stroke-w) solid var(--ld-stroke);
}

.card-detail-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 6px;
}

.detail-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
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
