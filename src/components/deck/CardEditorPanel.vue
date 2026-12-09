<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import MarkdownBody from '@/components/MarkdownBody.vue';
import FlashcardChoiceList from '@/components/FlashcardChoiceList.vue';
import MarkdownEditor from '@/components/markdown/MarkdownEditor.vue';
import { useI18n } from '@/i18n';
import type { CardWithState } from '@/data/services/deckService';
import type { DeckRow } from '@/data/rows';
import { parseFlashcard, splitAnswerLineText } from '@/utils/flashcardMarkdown';
import { getDatabase } from '@/platform/db';
import { pickImageAsDataUrl } from '@/platform/image';
import { makeCommandContext } from '@/platform/appContext';
import { moveCardToChapter, updateCard } from '@/data/commands';
import { useDeckStore } from '@/stores/deck';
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
  /** 复习页等弹层里不提供全屏展开 */
  expandable?: boolean;
  /** 打开后把焦点放进编辑器 */
  autofocus?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  saved: [payload: { front: string; back: string }];
}>();

const BODY_MAX = 200000;

const deckStore = useDeckStore();
const { showToast } = useToast();
const { t } = useI18n();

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
type EditorViewMode = 'live' | 'split' | 'source';
const viewMode = ref<EditorViewMode>('live');
const editorRef = ref<{
  insert: (text: string) => void;
  focus: () => void;
} | null>(null);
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

function setViewMode(next: EditorViewMode): void {
  viewMode.value = next;
}

function insert(text: string): void {
  if (body.value.length + text.length > BODY_MAX) {
    showToast(t('deck.cardEdit.contentTooLong'));
    return;
  }
  editorRef.value?.insert(text);
}

function insertAnswerLine(): void {
  insert('\n?\n');
}

function insertHighlight(): void {
  insert(t('deck.cardEdit.highlightInsert'));
}

function insertCloze(): void {
  insert(`{{${t('deck.cardEdit.clozeWord')}}}`);
}

function choiceTemplate(kind: 'single' | 'multiple' | 'judge'): string {
  if (kind === 'single') return t('deck.cardEdit.choiceSingleTemplate');
  if (kind === 'multiple') return t('deck.cardEdit.choiceMultipleTemplate');
  return t('deck.cardEdit.choiceJudgeTemplate');
}

function toggleChoice(): void {
  choiceOpen.value = !choiceOpen.value;
  if (choiceOpen.value) imageOpen.value = false;
}

function insertChoice(kind: 'single' | 'multiple' | 'judge'): void {
  insert(choiceTemplate(kind));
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
  insert(`\n![${t('deck.cardEdit.imageAlt')}](${url})\n`);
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
    showToast(t('deck.cardEdit.frontRequired'));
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
      showToast(t('deck.cardEdit.saved'));
    } else {
      const ok = await deckStore.addCard(
        nextFront,
        nextBack,
        chapterId.value || null,
      );
      if (!ok) {
        showToast(deckStore.error || t('deck.cardEdit.addFailed'));
        return;
      }
      showToast(t('deck.cardEdit.added'));
    }
    emit('saved', { front: nextFront, back: nextBack });
  } catch (errorValue) {
    showToast(messageOf(errorValue));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Teleport to="#deck-editor-focus" :disabled="!expanded">
    <div class="card-editor" :class="{ 'is-expanded': expanded }">
      <div class="editor-shell">
        <div class="editor-head-row">
          <div class="editor-title-group">
            <h2 class="card-detail-title">
              {{
                mode === 'create'
                  ? t('deck.editor.newCard')
                  : t('deck.preview.editCard')
              }}
            </h2>
            <span class="editor-order">{{ order }} / {{ total }}</span>
            <div
              class="editor-mode"
              role="group"
              :aria-label="t('deck.cardEdit.modeLabel')"
            >
              <button
                type="button"
                class="editor-mode-btn"
                :class="{ 'is-active': viewMode === 'live' }"
                :aria-pressed="viewMode === 'live'"
                @click="setViewMode('live')"
              >
                {{ t('deck.cardEdit.modeLive') }}
              </button>
              <button
                type="button"
                class="editor-mode-btn"
                :class="{ 'is-active': viewMode === 'split' }"
                :aria-pressed="viewMode === 'split'"
                @click="setViewMode('split')"
              >
                {{ t('deck.cardEdit.modeSplit') }}
              </button>
              <button
                type="button"
                class="editor-mode-btn"
                :class="{ 'is-active': viewMode === 'source' }"
                :aria-pressed="viewMode === 'source'"
                @click="setViewMode('source')"
              >
                {{ t('deck.cardEdit.modeSource') }}
              </button>
            </div>
          </div>
          <div class="editor-actions">
            <button
              v-if="expandable !== false"
              type="button"
              class="editor-expand"
              :class="{ 'is-active': expanded }"
              :aria-label="
                expanded
                  ? t('deck.cardEdit.collapseEditor')
                  : t('deck.cardEdit.expandEditor')
              "
              :title="
                expanded
                  ? t('deck.cardEdit.collapseEditor')
                  : t('deck.cardEdit.expandEditor')
              "
              :aria-pressed="expanded"
              @click="expanded = !expanded"
            >
              <PixelIcon name="expand" :size="16" aria-hidden="true" />
            </button>
            <PixelButton variant="ghost" size="sm" @click="emit('close')">
              {{ t('common.cancel') }}
            </PixelButton>
            <PixelButton size="sm" :disabled="busy" @click="save">{{
              t('common.save')
            }}</PixelButton>
          </div>
        </div>

        <div class="editor-edit-body">
          <div
            class="editor-columns"
            :class="{ 'is-split': viewMode === 'split' }"
          >
            <div class="field editor-field">
              <div class="editor-field-head">
                <span class="field-label">{{
                  t('deck.cardEdit.fieldLabel')
                }}</span>
                <span class="editor-foot-hint">{{
                  t('deck.cardEdit.hint')
                }}</span>
              </div>
              <div class="editor-sheet">
                <MarkdownEditor
                  ref="editorRef"
                  :model-value="body"
                  :mode="viewMode === 'live' ? 'live' : 'source'"
                  :placeholder="t('deck.cardEdit.bodyPlaceholder')"
                  :aria-label="t('deck.cardEdit.fieldLabel')"
                  :autofocus="autofocus === true"
                  @update:model-value="body = $event"
                />
              </div>
              <div class="editor-foot">
                <span class="editor-count">{{
                  t('deck.cardEdit.charCount', { count: charCount })
                }}</span>
                <div class="editor-tools">
                  <button
                    type="button"
                    class="editor-tool"
                    @click="insertHighlight"
                  >
                    {{ t('deck.cardEdit.toolHighlight') }}
                  </button>
                  <button
                    type="button"
                    class="editor-tool"
                    @click="insertAnswerLine"
                  >
                    {{ t('deck.cardEdit.toolAnswerLine') }}
                  </button>
                  <button
                    type="button"
                    class="editor-tool"
                    :class="{ 'is-active': imageOpen }"
                    @click="toggleImage"
                  >
                    {{ t('deck.cardEdit.toolImage') }}
                  </button>
                  <button
                    type="button"
                    class="editor-tool"
                    @click="insertCloze"
                  >
                    {{ t('deck.cardEdit.toolCloze') }}
                  </button>
                  <button
                    type="button"
                    class="editor-tool"
                    :class="{ 'is-active': choiceOpen }"
                    @click="toggleChoice"
                  >
                    {{ t('deck.cardEdit.toolChoice') }}
                  </button>
                </div>
              </div>
            </div>

            <div v-if="viewMode === 'split'" class="editor-preview-pane">
              <div class="preview-card">
                <div class="card-block is-question">
                  <div class="card-label">{{ t('deck.preview.front') }}</div>
                  <MarkdownBody :html="preview.questionHtml" />
                </div>
                <FlashcardChoiceList
                  v-if="preview.isChoice"
                  :choices="preview.choices"
                  revealed
                />
                <div v-if="hasAnswer" class="card-block is-answer">
                  <div class="card-label">{{ t('deck.card.answer') }}</div>
                  <MarkdownBody :html="preview.answerHtml" />
                </div>
              </div>
            </div>
          </div>

          <div v-if="choiceOpen" class="choice-panel">
            <button
              type="button"
              class="editor-tool"
              @click="insertChoice('single')"
            >
              {{ t('deck.cardEdit.single') }}
            </button>
            <button
              type="button"
              class="editor-tool"
              @click="insertChoice('multiple')"
            >
              {{ t('deck.cardEdit.multiple') }}
            </button>
            <button
              type="button"
              class="editor-tool"
              @click="insertChoice('judge')"
            >
              {{ t('deck.cardEdit.judge') }}
            </button>
          </div>

          <div v-if="imageOpen" class="image-panel">
            <input
              ref="imageInputRef"
              v-model="imageUrl"
              class="text-input image-input"
              :placeholder="t('deck.cardEdit.imageUrlLabel')"
              :aria-label="t('deck.cardEdit.imageUrlLabel')"
              @keydown.enter.prevent="insertImageUrl"
            />
            <div class="image-actions">
              <PixelButton
                size="sm"
                variant="ghost"
                :disabled="pickingImage"
                @click="chooseLocalImage"
              >
                {{
                  pickingImage
                    ? t('deck.cardEdit.processing')
                    : t('deck.cardEdit.localImage')
                }}
              </PixelButton>
              <PixelButton
                size="sm"
                :disabled="!imageUrl.trim()"
                @click="insertImageUrl"
              >
                {{ t('deck.cardEdit.insertLink') }}
              </PixelButton>
              <PixelButton size="sm" variant="ghost" @click="imageOpen = false">
                {{ t('common.cancel') }}
              </PixelButton>
            </div>
          </div>

          <div v-if="chapters.length" class="field editor-chapters">
            <span class="field-label">{{ t('deck.chapters.entity') }}</span>
            <div class="chapter-chips">
              <button
                type="button"
                class="chapter-chip"
                :class="{ 'is-active': chapterId === '' }"
                @click="chapterId = ''"
              >
                {{ t('deck.ungroupedChapter') }}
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
  padding: var(--ld-space-24) var(--ld-space-28) var(--ld-space-48);
}

.card-editor.is-expanded {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: var(--ld-space-18) var(--ld-space-28) var(--ld-space-24);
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

.editor-columns {
  display: flex;
  flex-direction: column;
  gap: var(--ld-space-14);
  min-height: 0;
}

.editor-columns.is-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: stretch;
}

.card-editor.is-expanded .editor-columns {
  flex: 1;
  min-height: 0;
}

.editor-field {
  display: flex;
  flex-direction: column;
  min-height: 0;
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
  gap: var(--ld-space-10) var(--ld-space-12);
  margin-bottom: var(--ld-space-16);
  padding-bottom: var(--ld-space-12);
  border-bottom: var(--ld-stroke-w) solid var(--ld-line);
}

.editor-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ld-space-10);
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
  padding: 3px var(--ld-space-10);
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
  gap: var(--ld-space-8);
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
  gap: 4px var(--ld-space-12);
}

/* 输入区做成一张卡，焦点环落在卡片上，避免整块大边框。 */
.editor-sheet {
  display: flex;
  min-height: 0;
  padding: var(--ld-space-16) var(--ld-space-18);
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

/* 非全屏时给编辑器一个稳定的写作高度；全屏时跟随剩余空间。 */
.editor-sheet :deep(.markdown-editor) {
  min-height: 280px;
}

.card-editor.is-expanded .editor-sheet :deep(.markdown-editor) {
  min-height: 0;
}

.editor-preview-pane {
  min-height: 0;
  overflow-y: auto;
}

.card-editor.is-expanded .editor-preview-pane {
  max-height: none;
}

.editor-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8) var(--ld-space-12);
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
  padding: 4px var(--ld-space-10);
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
  margin-top: var(--ld-space-8);
  padding: var(--ld-space-8);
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
  padding: 4px var(--ld-space-10);
  background-color: var(--ld-panel);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.editor-chapters {
  margin-top: var(--ld-space-14);
}

.chapter-chip.is-active {
  font-weight: 700;
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.editor-preview-pane .preview-card {
  width: 100%;
  padding: var(--ld-space-20);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.editor-preview-pane .preview-card :deep(.markdown-body) {
  font-size: var(--ld-fs-reading);
  line-height: 1.7;
}

.card-block {
  margin-top: var(--ld-space-18);
}

.card-block.is-question {
  margin-top: 0;
}

.card-block.is-answer {
  padding-top: var(--ld-space-14);
  border-top: var(--ld-stroke-w) dashed var(--ld-line);
}

.card-label {
  margin-bottom: 6px;
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

@media (max-width: 1180px) {
  .card-editor {
    padding: var(--ld-space-18) var(--ld-space-18) var(--ld-space-40);
  }

  .editor-columns.is-split {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
