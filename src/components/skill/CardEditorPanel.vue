<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import MarkdownBody from '@/components/MarkdownBody.vue';
import type { CardWithState } from '@/data/services/skillService';
import type { DeckRow } from '@/data/rows';
import { parseFlashcard } from '@/utils/flashcardMarkdown';
import { getDatabase } from '@/platform/db';
import { makeCommandContext } from '@/platform/appContext';
import { moveCardToChapter, updateCard } from '@/data/commands/skillCommands';
import { useSkillStore } from '@/stores/skill';
import { useToast } from '@/composables/useToast';
import { messageOf } from '@/utils/error';

const props = defineProps<{
  mode: 'create' | 'edit';
  card: CardWithState | null;
  chapters: DeckRow[];
  /** 新建时默认落到的章节（跟随当前章节筛选） */
  defaultChapterId: string;
  order: number;
  total: number;
}>();

const emit = defineEmits<{ close: []; saved: [] }>();

const MARKUP_SNIPPETS = {
  highlight: '==高亮==',
  cloze: '{{填空}}',
  choice: '\n\n- [ ] 选项 A\n- [ ] 选项 B\n- [x] 正确选项\n',
} as const;

const skill = useSkillStore();
const { showToast } = useToast();

const front = ref(props.card?.card.front ?? '');
const back = ref(props.card?.card.back ?? '');
const chapterId = ref(props.card?.card.chapter_id ?? props.defaultChapterId);
const originalChapterId = ref(chapterId.value);
const busy = ref(false);
const viewMode = ref<'edit' | 'preview'>('edit');
const activeField = ref<'front' | 'back'>('front');
const frontRef = ref<HTMLTextAreaElement | null>(null);
const backRef = ref<HTMLTextAreaElement | null>(null);

const preview = computed(() => parseFlashcard(front.value, back.value));

/** 把 Markdown 片段插到当前聚焦的输入框光标处。 */
function insertMarkup(text: string): void {
  const isBack = activeField.value === 'back';
  const element = isBack ? backRef.value : frontRef.value;
  const current = isBack ? back.value : front.value;
  const start = element?.selectionStart ?? current.length;
  const end = element?.selectionEnd ?? current.length;
  const next = current.slice(0, start) + text + current.slice(end);
  if (isBack) back.value = next;
  else front.value = next;
  void nextTick(() => {
    element?.focus();
    const caret = start + text.length;
    element?.setSelectionRange(caret, caret);
  });
}

async function save(): Promise<void> {
  if (busy.value) return;
  const nextFront = front.value.trim();
  const nextBack = back.value.trim();
  if (!nextFront || !nextBack) {
    showToast('正面和背面都要填');
    return;
  }
  const cardId = props.card?.card.id;
  busy.value = true;
  try {
    if (props.mode === 'edit' && cardId) {
      const db = await getDatabase();
      await updateCard(db, makeCommandContext(), {
        cardId,
        front: nextFront,
        back: nextBack,
      });
      if (chapterId.value !== originalChapterId.value) {
        await moveCardToChapter(db, makeCommandContext(), {
          cardId,
          chapterId: chapterId.value || null,
        });
      }
      showToast('卡片已保存');
    } else {
      const ok = await skill.addCard(
        nextFront,
        nextBack,
        chapterId.value || null,
      );
      if (!ok) return;
      showToast('卡片已添加');
    }
    emit('saved');
  } catch (errorValue) {
    showToast(messageOf(errorValue));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="card-editor">
    <div class="editor-head-row">
      <div class="editor-title-group">
        <h2 class="card-detail-title">
          {{ mode === 'create' ? '新建卡片' : '编辑卡片' }}
        </h2>
        <span class="editor-order">{{ order }} / {{ total }}</span>
        <div class="editor-mode">
          <button
            type="button"
            class="editor-mode-btn"
            :class="{ 'is-active': viewMode === 'edit' }"
            @click="viewMode = 'edit'"
          >
            编辑
          </button>
          <button
            type="button"
            class="editor-mode-btn"
            :class="{ 'is-active': viewMode === 'preview' }"
            @click="viewMode = 'preview'"
          >
            预览
          </button>
        </div>
      </div>
      <div class="editor-actions">
        <PixelButton variant="ghost" size="sm" @click="emit('close')">
          取消
        </PixelButton>
        <PixelButton size="sm" :disabled="busy" @click="save">保存</PixelButton>
      </div>
    </div>

    <div v-if="viewMode === 'preview'" class="editor-preview">
      <div class="card-block">
        <div class="card-label">正面</div>
        <MarkdownBody :html="preview.questionHtml" />
      </div>
      <div class="card-block is-answer">
        <div class="card-label">背面</div>
        <MarkdownBody :html="preview.answerHtml" />
      </div>
    </div>

    <template v-else>
      <div class="field">
        <span class="field-label">正面 / 问题</span>
        <textarea
          ref="frontRef"
          v-model="front"
          class="text-area is-tall"
          placeholder="支持 Markdown、图片、选择题标记"
          @focus="activeField = 'front'"
        />
      </div>
      <div class="field">
        <span class="field-label">背面 / 答案</span>
        <textarea
          ref="backRef"
          v-model="back"
          class="text-area is-tall"
          placeholder="答案、解析或补充说明"
          @focus="activeField = 'back'"
        />
      </div>
      <div class="editor-tools">
        <button
          type="button"
          class="editor-tool"
          @click="insertMarkup(MARKUP_SNIPPETS.highlight)"
        >
          高亮
        </button>
        <button
          type="button"
          class="editor-tool"
          @click="insertMarkup(MARKUP_SNIPPETS.cloze)"
        >
          挖空
        </button>
        <button
          type="button"
          class="editor-tool"
          @click="insertMarkup(MARKUP_SNIPPETS.choice)"
        >
          选择题
        </button>
        <span class="editor-tools-hint">
          插入到「{{ activeField === 'back' ? '背面' : '正面' }}」
        </span>
      </div>
    </template>

    <div v-if="chapters.length" class="field">
      <span class="field-label">章节</span>
      <select v-model="chapterId" class="select-input">
        <option value="">未分章</option>
        <option
          v-for="chapter in chapters"
          :key="chapter.id"
          :value="chapter.id"
        >
          {{ chapter.name }}
        </option>
      </select>
    </div>
  </div>
</template>

<style scoped>
.card-editor {
  padding: 24px 28px 48px;
}

.card-detail-title {
  margin: 0;
  font-size: var(--ld-fs-page-title);
  font-weight: 700;
  color: var(--ld-ink);
}

.editor-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.editor-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.editor-order {
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.editor-mode {
  display: inline-flex;
  padding: 2px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
}

.editor-mode-btn {
  padding: 3px 10px;
  background: transparent;
  border: 0;
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  cursor: pointer;
}

.editor-mode-btn.is-active {
  background-color: var(--ld-panel);
  color: var(--ld-ink);
  box-shadow: 0 1px 2px var(--ld-shadow);
}

.editor-actions {
  display: flex;
  gap: 8px;
}

.editor-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
}

.editor-tool {
  padding: 4px 9px;
  background-color: var(--ld-panel);
  border: 1px solid var(--ld-line);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.editor-tool:hover {
  border-color: var(--ld-accent);
  color: var(--ld-ink);
}

.editor-tools-hint {
  margin-left: auto;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.editor-preview .card-block:first-child {
  margin-top: 0;
}

.card-block {
  margin-top: 18px;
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

.text-area.is-tall {
  min-height: 160px;
}

@media (max-width: 1180px) {
  .card-editor {
    padding: 18px 18px 40px;
  }
}
</style>
