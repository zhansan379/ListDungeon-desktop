<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from '@/i18n';
import { choiceKind, type ChoiceOption } from '@/utils/flashcardMarkdown';

const props = defineProps<{
  choices: ChoiceOption[];
  revealed?: boolean;
}>();

const { t } = useI18n();

const kind = computed(() => choiceKind(props.choices));
const kindLabel = computed(() => {
  if (kind.value === 'judge') return t('components.flashJudge');
  return kind.value === 'multiple'
    ? t('components.flashMultiple')
    : t('components.flashSingle');
});
</script>

<template>
  <div class="choice-block">
    <div
      class="choice-list"
      role="list"
      :aria-label="t('components.flashOptions')"
    >
      <div
        v-for="option in choices"
        :key="option.index"
        class="choice-row"
        :class="{ 'is-correct': revealed && option.correct }"
        role="listitem"
      >
        <span class="choice-radio" aria-hidden="true" />
        <span class="choice-text" v-html="option.html" />
      </div>
    </div>
    <div class="choice-kind">{{ kindLabel }}</div>
  </div>
</template>

<style scoped>
.choice-block {
  margin-top: var(--ld-space-12);
}

.choice-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.choice-row {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
  min-height: 40px;
  padding: 7px var(--ld-space-10);
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.choice-row.is-correct {
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-success);
}

.choice-radio {
  flex: none;
  width: 16px;
  height: 16px;
  background-color: var(--ld-surface);
  border: 2px solid var(--ld-accent);
  border-radius: 999px;
}

.choice-row.is-correct .choice-radio {
  background-color: var(--ld-success);
  border-color: var(--ld-success);
  box-shadow: inset 0 0 0 3px var(--ld-surface);
}

.choice-text {
  flex: 1;
  min-width: 0;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.6;
  color: var(--ld-ink);
  word-break: break-word;
}

.choice-kind {
  margin-top: 6px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}
</style>
