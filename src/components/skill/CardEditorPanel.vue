<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import MarkdownBody from '@/components/MarkdownBody.vue';
import FlashcardChoiceList from '@/components/FlashcardChoiceList.vue';
import type { CardWithState } from '@/data/services/skillService';
import type { DeckRow } from '@/data/rows';
import { parseFlashcard, splitAnswerLineText } from '@/utils/flashcardMarkdown';
import { getDatabase } from '@/platform/db';
import { pickImageAsDataUrl } from '@/platform/image';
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

const BODY_MAX = 200000;

const skill = useSkillStore();
const { showToast } = useToast();

/** 把分开存储的正面/背面拼回单框文本；已有答案线时也合并成一条。 */
function composeBody(question: string, answer: string): string {
  const normalized = question.replace(/\r\n/g, '\n');
  const split = splitAnswerLineText(normalized);
  const head = (split ? split.question : normalized).trim();
  const parts = [split?.answer ?? '', answer.replace(/\r\n/g, '\n')]
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) return head;
  return `${head}\n?\n${parts.join('\n\n')}`;
}

const body = ref(
  composeBody(props.card?.card.front ?? '', props.card?.card.back ?? ''),
);
const chapterId = ref(props.card?.card.chapter_id ?? props.defaultChapterId);
const originalChapterId = ref(chapterId.value);
const busy = ref(false);
const viewMode = ref<'edit' | 'preview'>('edit');
const previewRevealed = ref(false);
const bodyRef = ref<HTMLTextAreaElement | null>(null);
const imageInputRef = ref<HTMLInputElement | null>(null);
const imageOpen = ref(false);
const imageUrl = ref('');
const pickingImage = ref(false);
const choiceOpen = ref(false);
const expanded = ref(false);

const answerSplit = computed(() => splitAnswerLineText(body.value));
const questionText = computed(() =>
  (answerSplit.value ? answerSplit.value.question : body.value).trim(),
);
const answerText = computed(() => (answerSplit.value?.answer ?? '').trim());
const hasAnswer = computed(() => answerText.value !== '');
const charCount = computed(() => body.value.length);
const preview = computed(() =>
  parseFlashcard(questionText.value, answerText.value),
);
const canReveal = computed(() => hasAnswer.value || preview.value.isChoice);

function setViewMode(next: 'edit' | 'preview'): void {
  viewMode.value = next;
  previewRevealed.value = false;
}

function insert(text: string): void {
  if (body.value.length + text.length > BODY_MAX) {
    showToast('内容超出长度上限');
    return;
  }
  const element = bodyRef.value;
  const start = element?.selectionStart ?? body.value.length;
  const end = element?.selectionEnd ?? body.value.length;
  body.value = body.value.slice(0, start) + text + body.value.slice(end);
  const caret = start + text.length;
  void nextTick(() => {
    element?.focus();
    element?.setSelectionRange(caret, caret);
  });
}

function insertAnswerLine(): void {
  insert('\n?\n');
}

function insertHighlight(): void {
  insert('==高亮==');
}

function insertCloze(): void {
  insert('{{填空}}');
}

const CHOICE_TEMPLATES = {
  single: '\n\n- [ ] 选项 A\n- [ ] 选项 B\n- [ ] 选项 C\n- [x] 正确选项\n',
  multiple:
    '\n\n- [x] 正确选项 A\n- [x] 正确选项 B\n- [ ] 错误选项 C\n- [ ] 错误选项 D\n',
  judge: '\n\n- [x] 正确\n- [ ] 错误\n',
} as const;

function toggleChoice(): void {
  choiceOpen.value = !choiceOpen.value;
  if (choiceOpen.value) imageOpen.value = false;
}

function insertChoice(kind: 'single' | 'multiple' | 'judge'): void {
  insert(CHOICE_TEMPLATES[kind]);
  choiceOpen.value = false;
}

function toggleImage(): void {
  imageOpen.value = !imageOpen.value;
  imageUrl.value = '';
  if (imageOpen.value) {
    choiceOpen.value = false;
    void nextTick(() => imageInputRef.value?.focus());
  }
}

function insertImageMarkdown(url: string): void {
  insert(`\n![图片](${url})\n`);
  imageOpen.value = false;
  imageUrl.value = '';
}

function insertImageUrl(): void {
  const url = imageUrl.value.trim();
  if (!url) return;
  insertImageMarkdown(url);
}

async function chooseLocalImage(): Promise<void> {
  if (pickingImage.value) return;
  pickingImage.value = true;
  try {
    const dataUrl = await pickImageAsDataUrl();
    if (!dataUrl) return;
    insertImageMarkdown(dataUrl);
  } catch (errorValue) {
    showToast(messageOf(errorValue));
  } finally {
    pickingImage.value = false;
  }
}

async function save(): Promise<void> {
  if (busy.value) return;
  const nextFront = questionText.value;
  const nextBack = answerText.value;
  if (!nextFront) {
    showToast('先写题面');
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
      if (!ok) {
        showToast(skill.error || '卡片添加失败');
        return;
      }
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
  <Teleport to="#skill-editor-focus" :disabled="!expanded">
    <div class="card-editor" :class="{ 'is-expanded': expanded }">
      <div class="editor-shell">
        <div class="editor-head-row">
          <div class="editor-title-group">
            <h2 class="card-detail-title">
              {{ mode === 'create' ? '新建卡片' : '编辑卡片' }}
            </h2>
            <span class="editor-order">{{ order }} / {{ total }}</span>
            <div class="editor-mode" role="group" aria-label="编辑或预览">
              <button
                type="button"
                class="editor-mode-btn"
                :class="{ 'is-active': viewMode === 'edit' }"
                :aria-pressed="viewMode === 'edit'"
                @click="setViewMode('edit')"
              >
                编辑
              </button>
              <button
                type="button"
                class="editor-mode-btn"
                :class="{ 'is-active': viewMode === 'preview' }"
                :aria-pressed="viewMode === 'preview'"
                @click="setViewMode('preview')"
              >
                预览
              </button>
            </div>
          </div>
          <div class="editor-actions">
            <button
              type="button"
              class="editor-expand"
              :class="{ 'is-active': expanded }"
              :aria-label="expanded ? '还原编辑区域' : '放大编辑区域'"
              :title="expanded ? '还原编辑区域' : '放大编辑区域'"
              :aria-pressed="expanded"
              @click="expanded = !expanded"
            >
              <PixelIcon name="expand" :size="16" aria-hidden="true" />
            </button>
            <PixelButton variant="ghost" size="sm" @click="emit('close')">
              取消
            </PixelButton>
            <PixelButton size="sm" :disabled="busy" @click="save"
              >保存</PixelButton
            >
          </div>
        </div>

        <div v-if="viewMode === 'preview'" class="editor-preview">
          <div class="preview-card">
            <div class="card-block is-question">
              <div class="card-label">题面</div>
              <MarkdownBody :html="preview.questionHtml" />
            </div>
            <FlashcardChoiceList
              v-if="preview.isChoice"
              :choices="preview.choices"
              :revealed="previewRevealed"
            />
            <div
              v-if="previewRevealed && hasAnswer"
              class="card-block is-answer"
            >
              <div class="card-label">答案</div>
              <MarkdownBody :html="preview.answerHtml" />
            </div>
          </div>

          <div class="preview-actions">
            <PixelButton
              v-if="canReveal"
              size="sm"
              variant="ghost"
              @click="previewRevealed = !previewRevealed"
            >
              {{ previewRevealed ? '收起答案' : '查看答案' }}
            </PixelButton>
            <span v-else class="preview-empty">这张卡还没有答案</span>
          </div>
        </div>

        <div v-else class="editor-edit-body">
          <div class="field editor-field">
            <div class="editor-field-head">
              <span class="field-label">题面与答案</span>
              <span class="editor-foot-hint">用单独一行 ? 分隔题面和答案</span>
            </div>
            <div class="editor-sheet">
              <textarea
                ref="bodyRef"
                v-model="body"
                class="text-area body-area"
                :maxlength="BODY_MAX"
                placeholder="先写题面；另起一行输入 ?，下一行开始写答案"
              />
            </div>
            <div class="editor-foot">
              <span class="editor-count">{{ charCount }} 字</span>
              <div class="editor-tools">
                <button
                  type="button"
                  class="editor-tool"
                  @click="insertHighlight"
                >
                  高亮
                </button>
                <button
                  type="button"
                  class="editor-tool"
                  @click="insertAnswerLine"
                >
                  答案线
                </button>
                <button
                  type="button"
                  class="editor-tool"
                  :class="{ 'is-active': imageOpen }"
                  @click="toggleImage"
                >
                  图片
                </button>
                <button type="button" class="editor-tool" @click="insertCloze">
                  挖空
                </button>
                <button
                  type="button"
                  class="editor-tool"
                  :class="{ 'is-active': choiceOpen }"
                  @click="toggleChoice"
                >
                  选择题
                </button>
              </div>
            </div>
          </div>

          <div v-if="choiceOpen" class="choice-panel">
            <button
              type="button"
              class="editor-tool"
              @click="insertChoice('single')"
            >
              单选题
            </button>
            <button
              type="button"
              class="editor-tool"
              @click="insertChoice('multiple')"
            >
              多选题
            </button>
            <button
              type="button"
              class="editor-tool"
              @click="insertChoice('judge')"
            >
              判断题
            </button>
          </div>

          <div v-if="imageOpen" class="image-panel">
            <input
              ref="imageInputRef"
              v-model="imageUrl"
              class="text-input image-input"
              placeholder="图片链接"
              aria-label="图片链接"
              @keydown.enter.prevent="insertImageUrl"
            />
            <div class="image-actions">
              <PixelButton
                size="sm"
                variant="ghost"
                :disabled="pickingImage"
                @click="chooseLocalImage"
              >
                {{ pickingImage ? '读取中…' : '本地图片' }}
              </PixelButton>
              <PixelButton
                size="sm"
                :disabled="!imageUrl.trim()"
                @click="insertImageUrl"
              >
                插入链接
              </PixelButton>
              <PixelButton size="sm" variant="ghost" @click="imageOpen = false">
                取消
              </PixelButton>
            </div>
          </div>

          <div v-if="chapters.length" class="field editor-chapters">
            <span class="field-label">章节</span>
            <div class="chapter-chips">
              <button
                type="button"
                class="chapter-chip"
                :class="{ 'is-active': chapterId === '' }"
                @click="chapterId = ''"
              >
                未分章
              </button>
              <button
                v-for="chapter in chapters"
                :key="chapter.id"
                type="button"
                class="chapter-chip"
                :class="{ 'is-active': chapterId === chapter.id }"
                @click="chapterId = chapter.id"
              >
                {{ chapter.name }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.card-editor {
  box-sizing: border-box;
  padding: 24px 28px 48px;
}

.card-editor.is-expanded {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 18px 28px 24px;
  overflow-y: auto;
  background-color: var(--ld-bg);
}

.editor-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 900px;
  min-height: 0;
  margin: 0 auto;
}

.card-editor.is-expanded .editor-shell {
  flex: 1;
}

.card-editor.is-expanded .editor-head-row {
  flex: none;
}

.editor-edit-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.card-editor.is-expanded .editor-edit-body {
  flex: 1;
  min-height: 0;
}

.card-editor.is-expanded .editor-field {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.card-editor.is-expanded .body-area {
  flex: 1;
  min-height: 0;
  resize: none;
}

.card-editor.is-expanded .editor-preview {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.card-detail-title {
  margin: 0;
  font-size: var(--ld-fs-section);
  font-weight: 700;
  color: var(--ld-ink);
}

.editor-head-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 12px;
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: var(--ld-stroke-w) solid var(--ld-line);
}

.editor-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.editor-order {
  padding: 1px 7px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
  background-color: var(--ld-bg-alt);
  border-radius: var(--ld-radius);
}

.editor-mode {
  display: inline-flex;
  padding: 2px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.editor-mode-btn {
  padding: 3px 10px;
  background: transparent;
  border: 0;
  border-radius: calc(var(--ld-radius) - 3px);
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
  flex: none;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.editor-actions > * {
  flex: none;
}

.editor-expand {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  background-color: transparent;
  border: 1px solid var(--ld-line);
  color: var(--ld-muted);
  cursor: pointer;
}

.editor-expand:hover {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
  border-color: var(--ld-accent);
}

.editor-expand.is-active {
  color: var(--ld-ink);
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.editor-expand :deep(.pxi) {
  background-color: currentColor;
}

.editor-field-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
}

/* 输入区做成一张卡，焦点环落在卡片上，避免整块大边框。 */
.editor-sheet {
  display: flex;
  min-height: 0;
  padding: 16px 18px;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
  transition: border-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.editor-sheet:focus-within {
  border-color: var(--ld-accent);
}

.card-editor.is-expanded .editor-sheet {
  flex: 1;
}

.body-area {
  flex: 1;
  width: 100%;
  min-height: 280px;
  padding: 0;
  background-color: transparent;
  border: 0;
  border-radius: 0;
  font-size: var(--ld-fs-body);
  line-height: 1.75;
  resize: none;
}

.body-area:hover,
.body-area:focus,
.body-area:focus-visible {
  border-color: transparent;
  box-shadow: none;
  outline: none;
}

.editor-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin-top: 2px;
}

.editor-count {
  flex: none;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.editor-foot-hint {
  font-size: var(--ld-fs-micro);
  color: var(--ld-faint);
  text-align: right;
}

.editor-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 0;
  margin-left: auto;
}

.editor-tool {
  padding: 4px 10px;
  background-color: var(--ld-panel);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.editor-tool:hover,
.editor-tool.is-active {
  border-color: var(--ld-accent);
  color: var(--ld-ink);
}

.image-panel,
.choice-panel {
  margin-top: 8px;
  padding: 8px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.choice-panel {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.image-input {
  width: 100%;
  height: 30px;
  font-size: var(--ld-fs-caption);
}

.image-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.chapter-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

/* 全屏编辑时章节通常很多，收成一行横向滚动，避免把页面撑高。 */
.card-editor.is-expanded .chapter-chips {
  flex-wrap: nowrap;
  padding-bottom: 4px;
  overflow-x: auto;
}

.chapter-chip {
  flex: none;
  padding: 4px 10px;
  background-color: var(--ld-panel);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.editor-chapters {
  margin-top: 14px;
}

.chapter-chip.is-active {
  font-weight: 700;
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.editor-preview {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.editor-preview .preview-card {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 24px 28px;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.editor-preview .preview-card :deep(.markdown-body) {
  font-size: var(--ld-fs-reading);
  line-height: 1.7;
}

.card-block {
  margin-top: 18px;
}

.card-block.is-question {
  margin-top: 0;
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

.preview-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin-top: 14px;
}

.preview-empty {
  font-size: var(--ld-fs-micro);
  color: var(--ld-faint);
}

@media (max-width: 1180px) {
  .card-editor {
    padding: 18px 18px 40px;
  }
}
</style>
