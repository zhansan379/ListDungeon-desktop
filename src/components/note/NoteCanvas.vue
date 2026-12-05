<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import NoteDrawDialog from '@/components/note/NoteDrawDialog.vue';
import type { NoteRow } from '@/data/rows';
import { NOTE_COLORS, noteColorSpec, type NoteColor } from '@/domain/note';
import {
  compressNoteImage,
  clipboardImageFile,
  fileToNoteImage,
} from '@/platform/noteImage';
import { pickImageAsDataUrl } from '@/platform/image';
import { sanitizeNoteHtml } from '@/utils/noteHtml';
import { useI18n } from '@/i18n';

const props = withDefaults(
  defineProps<{ note: NoteRow; closable?: boolean }>(),
  { closable: false },
);

const emit = defineEmits<{
  content: [noteId: string, html: string];
  flush: [];
  color: [color: NoteColor];
  openList: [];
  close: [];
  remove: [];
}>();

const { t } = useI18n();

const editorEl = ref<HTMLElement | null>(null);
const menuEl = ref<HTMLElement | null>(null);
const sheetEl = ref<HTMLElement | null>(null);
const focused = ref(false);
const empty = ref(true);
const paletteOpen = ref(false);
const drawOpen = ref(false);
const drawBackground = ref<string | null>(null);
const editingImage = ref<HTMLImageElement | null>(null);
const menu = ref<{ x: number; y: number } | null>(null);
const menuImage = ref<HTMLImageElement | null>(null);
const menuPos = ref({ left: 0, top: 0 });
const menuPlaced = ref(false);
const selectedImage = ref<HTMLImageElement | null>(null);
const imageFrame = ref<{
  left: number;
  top: number;
  width: number;
  height: number;
} | null>(null);
const active = ref({
  bold: false,
  italic: false,
  underline: false,
  strike: false,
});

const MIN_IMAGE_WIDTH = 48;
const MAX_IMAGE_WIDTH = 4096;
const IMAGE_NUDGE = 16;
const IMAGE_RIGHT_MARGIN = 8;
/** 超过这个长度的纯文本按行拆块，避免整篇作为一个段落反复重排。 */
const LARGE_PLAIN_TEXT = 30_000;

interface ImageResize {
  image: HTMLImageElement;
  startX: number;
  startWidth: number;
  maxWidth: number;
}

let resizingImage: ImageResize | null = null;
let imageResizeObserver: ResizeObserver | null = null;

const spec = computed(() => noteColorSpec(props.note.color));
const sheetStyle = computed(() => ({
  backgroundColor: spec.value.bg,
  color: spec.value.ink,
}));

let savedRange: Range | null = null;
let syncing = false;
let contentTimer: ReturnType<typeof setTimeout> | undefined;
let contentDirty = false;
let contentNoteId = props.note.id;
const CONTENT_EMIT_DELAY = 320;

/**
 * 只判断有没有可见内容，不做整篇 innerHTML 序列化和正则替换。
 * 大文本通常第一段就有字，遍历会立刻返回。
 */
function editorHasContent(el: HTMLElement): boolean {
  if (el.querySelector('img')) return true;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue && node.nodeValue.trim()) return true;
  }
  return false;
}

function refreshEmpty(): void {
  const el = editorEl.value;
  empty.value = !el || !editorHasContent(el);
}

function emitContentNow(): void {
  if (contentTimer) {
    clearTimeout(contentTimer);
    contentTimer = undefined;
  }
  contentDirty = false;
  refreshEmpty();
  emit('content', contentNoteId, editorEl.value?.innerHTML ?? '');
}

function scheduleContentEmit(): void {
  contentDirty = true;
  if (contentTimer) clearTimeout(contentTimer);
  contentTimer = setTimeout(() => {
    contentTimer = undefined;
    if (!contentDirty) return;
    contentDirty = false;
    refreshEmpty();
    emit('content', contentNoteId, editorEl.value?.innerHTML ?? '');
    if (selectedImage.value) {
      if (selectedImage.value.isConnected) syncImageFrame();
      else clearImageSelection();
    }
  }, CONTENT_EMIT_DELAY);
}

function flushPendingContent(): void {
  if (!contentDirty) return;
  emitContentNow();
}

function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** 大段纯文本按行拆成块，布局和输入时只影响局部。 */
function plainTextToBlocks(text: string): string {
  const MAX_BLOCK_CHARS = 4000;
  const MAX_LINES_PER_BLOCK = 50;
  const lines = text.split(/\r?\n/).flatMap((line) => {
    if (line.length <= MAX_BLOCK_CHARS) return [line];
    const parts: string[] = [];
    for (let i = 0; i < line.length; i += MAX_BLOCK_CHARS) {
      parts.push(line.slice(i, i + MAX_BLOCK_CHARS));
    }
    return parts;
  });

  const blocks: string[] = [];
  let current: string[] = [];
  let chars = 0;
  const flush = (): void => {
    if (current.length === 0) return;
    const content = current.join('\n');
    blocks.push(
      content ? `<div>${escapeText(content)}</div>` : '<div><br></div>',
    );
    current = [];
    chars = 0;
  };

  for (const line of lines) {
    if (current.length > 0 && chars + line.length > MAX_BLOCK_CHARS) flush();
    current.push(line);
    chars += line.length + 1;
    if (current.length >= MAX_LINES_PER_BLOCK) flush();
  }
  flush();
  return blocks.join('');
}

function prepareEditorHtml(source: string): string {
  if (source.length >= LARGE_PLAIN_TEXT && !source.includes('<')) {
    return plainTextToBlocks(source);
  }
  return sanitizeNoteHtml(source);
}

const preparedCache = new Map<string, { source: string; html: string }>();
const PREPARED_CACHE_LIMIT = 4;
/** 单个文本节点超过这个长度就插入换行，避免一条超长行拖慢整篇排版。 */
const MAX_TEXT_NODE = 4000;

/**
 * 把超长文本节点切成多个短节点 + <br>。
 * 只处理真正超长的节点，普通段落不受影响；格式化标签（b/i/u/s）会继续包裹这些行。
 */
function splitLongTextNodes(root: HTMLElement): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const longNodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node instanceof Text && node.data.length > MAX_TEXT_NODE) {
      longNodes.push(node);
    }
  }
  for (const node of longNodes) {
    const parent = node.parentNode;
    if (!parent) continue;
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < node.data.length; i += MAX_TEXT_NODE) {
      if (i > 0) fragment.appendChild(document.createElement('br'));
      fragment.appendChild(
        document.createTextNode(node.data.slice(i, i + MAX_TEXT_NODE)),
      );
    }
    parent.replaceChild(fragment, node);
  }
}

/** 同一便签来回切换时复用已经清洗/拆块好的 HTML。 */
function prepareCached(noteId: string, source: string): string {
  const cached = preparedCache.get(noteId);
  if (cached && cached.source === source) return cached.html;
  const html = prepareEditorHtml(source);
  preparedCache.set(noteId, { source, html });
  if (preparedCache.size > PREPARED_CACHE_LIMIT) {
    const oldest = preparedCache.keys().next().value;
    if (oldest) preparedCache.delete(oldest);
  }
  return html;
}

function writeHtml(html: string): void {
  const el = editorEl.value;
  clearImageSelection();
  if (!el) return;
  syncing = true;
  el.innerHTML = prepareCached(contentNoteId, html);
  splitLongTextNodes(el);
  syncing = false;
  refreshEmpty();
}

/** 图片内容区的可用宽度（随窗口/侧栏宽度变化）。 */
function maxImageWidth(): number {
  const el = editorEl.value;
  if (!el) return 640;
  const style = getComputedStyle(el);
  const padding =
    (Number.parseFloat(style.paddingLeft) || 0) +
    (Number.parseFloat(style.paddingRight) || 0);
  return Math.min(
    MAX_IMAGE_WIDTH,
    Math.max(MIN_IMAGE_WIDTH, el.clientWidth - padding - IMAGE_RIGHT_MARGIN),
  );
}

function clampImageWidth(width: number, max: number): number {
  return Math.round(
    Math.max(MIN_IMAGE_WIDTH, Math.min(width, Math.max(MIN_IMAGE_WIDTH, max))),
  );
}

function clearImageSelection(): void {
  selectedImage.value = null;
  imageFrame.value = null;
}

function syncImageFrame(): void {
  const image = selectedImage.value;
  const sheet = sheetEl.value;
  if (!image || !image.isConnected) {
    clearImageSelection();
    return;
  }
  if (!sheet) return;
  const rect = image.getBoundingClientRect();
  if (rect.width === 0) {
    imageFrame.value = null;
    return;
  }
  const base = sheet.getBoundingClientRect();
  imageFrame.value = {
    left: rect.left - base.left,
    top: rect.top - base.top,
    width: rect.width,
    height: rect.height,
  };
}

function selectImage(image: HTMLImageElement): void {
  selectedImage.value = image;
  if (!image.complete) {
    image.addEventListener('load', syncImageFrame, { once: true });
  }
  requestAnimationFrame(syncImageFrame);
}

function onEditorClick(event: MouseEvent): void {
  const target = event.target;
  if (target instanceof HTMLImageElement) {
    selectImage(target);
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest('.note-image-frame')) return;
  if (target instanceof HTMLImageElement && editorEl.value?.contains(target)) {
    return;
  }
  clearImageSelection();
}

function onEditorScroll(): void {
  if (selectedImage.value) syncImageFrame();
}

function onImageResizeMove(event: PointerEvent): void {
  const resize = resizingImage;
  if (!resize) return;
  const width = clampImageWidth(
    resize.startWidth + (event.clientX - resize.startX),
    resize.maxWidth,
  );
  resize.image.setAttribute('width', String(width));
  resize.image.removeAttribute('height');
  syncImageFrame();
}

function endImageResize(): void {
  if (!resizingImage) return;
  resizingImage = null;
  window.removeEventListener('pointermove', onImageResizeMove);
  window.removeEventListener('pointerup', endImageResize);
  window.removeEventListener('pointercancel', endImageResize);
  afterCommand();
}

function startImageResize(event: PointerEvent): void {
  const image = selectedImage.value;
  if (!image) return;
  event.preventDefault();
  event.stopPropagation();
  resizingImage = {
    image,
    startX: event.clientX,
    startWidth: image.getBoundingClientRect().width,
    maxWidth: maxImageWidth(),
  };
  window.addEventListener('pointermove', onImageResizeMove);
  window.addEventListener('pointerup', endImageResize);
  window.addEventListener('pointercancel', endImageResize);
}

function nudgeImage(event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const image = selectedImage.value;
  if (!image) return;
  event.preventDefault();
  event.stopPropagation();
  const step = event.shiftKey ? IMAGE_NUDGE * 4 : IMAGE_NUDGE;
  const delta = event.key === 'ArrowRight' ? step : -step;
  const width = clampImageWidth(
    image.getBoundingClientRect().width + delta,
    maxImageWidth(),
  );
  image.setAttribute('width', String(width));
  image.removeAttribute('height');
  syncImageFrame();
  afterCommand();
}

watch(
  () => props.note.id,
  (id) => {
    // 切换便签前先把上一页尚未发出去的正文按旧 noteId 落给 store。
    flushPendingContent();
    contentNoteId = id;
    closeDraw();
    writeHtml(props.note.content);
    active.value = {
      bold: false,
      italic: false,
      underline: false,
      strike: false,
    };
  },
  { immediate: true },
);

function onInput(): void {
  if (syncing) return;
  // 不在每个按键上判断全文是否为空；延迟到内容真正发出去时再刷新占位。
  empty.value = false;
  scheduleContentEmit();
}

function captureSelection(): void {
  const el = editorEl.value;
  const selection = window.getSelection();
  if (!el || !selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.commonAncestorContainer)) return;
  savedRange = range.cloneRange();
}

function restoreSelection(): void {
  if (!savedRange) return;
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(savedRange);
}

function focusEditor(): void {
  const el = editorEl.value;
  if (!el) return;
  el.focus();
  restoreSelection();
}

/** 打开便签窗后把光标放到正文末尾，直接可以输入。 */
function focusEditorAtEnd(): void {
  const el = editorEl.value;
  if (!el) return;
  el.focus();
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
  savedRange = range.cloneRange();
}

defineExpose({ focusEditorAtEnd });

function updateActiveState(): void {
  if (!focused.value || !editorEl.value) return;
  try {
    active.value = {
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
      strike: document.queryCommandState('strikeThrough'),
    };
  } catch {
    // queryCommandState 在极端选区下可能抛错，保持原状态。
  }
}

function afterCommand(): void {
  captureSelection();
  updateActiveState();
  const el = editorEl.value;
  if (el) splitLongTextNodes(el);
  emitContentNow();
}

function runCommand(
  command: 'bold' | 'italic' | 'underline' | 'strikeThrough',
): void {
  focusEditor();
  document.execCommand('styleWithCSS', false, 'false');
  document.execCommand(command);
  afterCommand();
}

function insertHtml(html: string): void {
  focusEditor();
  document.execCommand('insertHTML', false, html);
  afterCommand();
}

function insertImage(src: string): void {
  focusEditor();
  document.execCommand('insertImage', false, src);
  const images = editorEl.value?.querySelectorAll('img');
  const last = images?.[images.length - 1];
  if (last) {
    last.removeAttribute('width');
    last.removeAttribute('height');
    last.setAttribute('alt', '');
    selectImage(last);
  }
  afterCommand();
}

function openDraw(): void {
  captureSelection();
  paletteOpen.value = false;
  editingImage.value = null;
  drawBackground.value = null;
  drawOpen.value = true;
}

function editImageInCanvas(): void {
  const image = menuImage.value;
  if (!image) return;
  menu.value = null;
  menuImage.value = null;
  editingImage.value = image;
  drawBackground.value = image.src;
  drawOpen.value = true;
}

function closeDraw(): void {
  drawOpen.value = false;
  editingImage.value = null;
  drawBackground.value = null;
}

function onDrawInsert(dataUrl: string): void {
  const target = editingImage.value;
  drawOpen.value = false;
  editingImage.value = null;
  drawBackground.value = null;
  if (target && target.isConnected) {
    if (target.src !== dataUrl) {
      target.src = dataUrl;
      target.removeAttribute('height');
      selectImage(target);
      afterCommand();
    }
    return;
  }
  insertImage(dataUrl);
}

async function pickImage(): Promise<void> {
  captureSelection();
  paletteOpen.value = false;
  const raw = await pickImageAsDataUrl();
  if (!raw) return;
  const src = await compressNoteImage(raw);
  insertImage(src);
}

async function onPaste(event: ClipboardEvent): Promise<void> {
  const image = clipboardImageFile(event);
  if (image) {
    event.preventDefault();
    const src = await fileToNoteImage(image);
    if (src) insertImage(src);
    return;
  }
  const html = event.clipboardData?.getData('text/html');
  if (!html) {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (text.length >= LARGE_PLAIN_TEXT) {
      event.preventDefault();
      insertHtml(plainTextToBlocks(text));
    }
    return;
  }
  event.preventDefault();
  const clean = sanitizeNoteHtml(html);
  if (clean) {
    insertHtml(clean);
    return;
  }
  const text = event.clipboardData?.getData('text/plain') ?? '';
  if (text)
    insertHtml(
      text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    );
}

function applyColor(color: NoteColor): void {
  emit('color', color);
  paletteOpen.value = false;
  menu.value = null;
  menuImage.value = null;
}

function openMenu(event: MouseEvent): void {
  event.preventDefault();
  captureSelection();
  const target = event.target;
  const image =
    target instanceof HTMLImageElement && editorEl.value?.contains(target)
      ? target
      : null;
  menuImage.value = image;
  if (image) selectImage(image);
  menu.value = { x: event.clientX, y: event.clientY };
  paletteOpen.value = false;
}

async function placeMenu(): Promise<void> {
  if (!menu.value) return;
  menuPlaced.value = false;
  menuPos.value = { left: menu.value.x, top: menu.value.y };
  await nextTick();
  const el = menuEl.value;
  if (!el) return;
  const edge = 8;
  const rect = el.getBoundingClientRect();
  const maxLeft = window.innerWidth - rect.width - edge;
  const maxTop = window.innerHeight - rect.height - edge;
  menuPos.value = {
    left:
      menu.value.x > maxLeft
        ? Math.max(edge, menu.value.x - rect.width)
        : Math.max(edge, menu.value.x),
    top: Math.max(edge, Math.min(menu.value.y, maxTop)),
  };
  menuPlaced.value = true;
}

watch(menu, () => {
  void placeMenu();
});

function closeMenu(): void {
  menu.value = null;
  menuImage.value = null;
}

function onSelectionChange(): void {
  if (!focused.value) return;
  captureSelection();
  updateActiveState();
}

function onGlobalPointer(event: MouseEvent): void {
  if (!menu.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.note-ctx-menu')) return;
  menu.value = null;
  menuImage.value = null;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    menu.value = null;
    menuImage.value = null;
    paletteOpen.value = false;
  }
}

function onFocus(): void {
  focused.value = true;
  captureSelection();
}

function chooseList(): void {
  menu.value = null;
  menuImage.value = null;
  emit('openList');
}

function chooseRemove(): void {
  menu.value = null;
  menuImage.value = null;
  emit('remove');
}

function onBlur(): void {
  focused.value = false;
  flushPendingContent();
  emit('flush');
}

const NOTE_FLUSH_EVENT = 'listdungeon-note-flush';

function onExternalFlush(): void {
  flushPendingContent();
}

onMounted(() => {
  writeHtml(props.note.content);
  document.addEventListener('selectionchange', onSelectionChange);
  window.addEventListener('click', onGlobalPointer);
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('pointerdown', onDocumentPointerDown);
  window.addEventListener('resize', syncImageFrame);
  window.addEventListener(NOTE_FLUSH_EVENT, onExternalFlush);
  if (sheetEl.value && typeof ResizeObserver !== 'undefined') {
    imageResizeObserver = new ResizeObserver(() => syncImageFrame());
    imageResizeObserver.observe(sheetEl.value);
  }
});

onUnmounted(() => {
  flushPendingContent();
  emit('flush');
  document.removeEventListener('selectionchange', onSelectionChange);
  window.removeEventListener('click', onGlobalPointer);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('pointerdown', onDocumentPointerDown);
  window.removeEventListener('resize', syncImageFrame);
  window.removeEventListener(NOTE_FLUSH_EVENT, onExternalFlush);
  window.removeEventListener('pointermove', onImageResizeMove);
  window.removeEventListener('pointerup', endImageResize);
  window.removeEventListener('pointercancel', endImageResize);
  imageResizeObserver?.disconnect();
  imageResizeObserver = null;
});
</script>

<template>
  <div
    ref="sheetEl"
    class="note-sheet"
    :style="sheetStyle"
    @contextmenu.prevent="openMenu"
  >
    <div
      ref="editorEl"
      class="note-editor"
      :class="{ 'is-empty': empty }"
      contenteditable="true"
      role="textbox"
      aria-multiline="true"
      data-autofocus
      :aria-label="t('note.editorLabel')"
      :data-placeholder="t('note.placeholder')"
      spellcheck="false"
      @input="onInput"
      @paste="onPaste"
      @click="onEditorClick"
      @scroll="onEditorScroll"
      @keyup="updateActiveState"
      @mouseup="updateActiveState"
      @focus="onFocus"
      @blur="onBlur"
    />

    <div
      v-if="selectedImage && imageFrame"
      class="note-image-frame"
      :style="{
        left: `${imageFrame.left}px`,
        top: `${imageFrame.top}px`,
        width: `${imageFrame.width}px`,
        height: `${imageFrame.height}px`,
      }"
      @contextmenu.prevent
    >
      <button
        type="button"
        class="note-image-handle is-e"
        :aria-label="t('note.imageResizeWidth')"
        :title="t('note.imageResizeWidth')"
        @pointerdown="startImageResize"
        @keydown="nudgeImage"
      />
      <button
        type="button"
        class="note-image-handle is-se"
        :aria-label="t('note.imageResizeCorner')"
        :title="t('note.imageResizeCorner')"
        @pointerdown="startImageResize"
        @keydown="nudgeImage"
      />
    </div>

    <div class="note-toolbar">
      <button
        type="button"
        class="note-tool"
        :class="{ 'is-active': active.bold }"
        :aria-label="t('note.bold')"
        :aria-pressed="active.bold"
        :title="t('note.bold')"
        @mousedown.prevent
        @click="runCommand('bold')"
      >
        <PixelIcon name="bold" :size="18" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="note-tool"
        :class="{ 'is-active': active.italic }"
        :aria-label="t('note.italic')"
        :aria-pressed="active.italic"
        :title="t('note.italic')"
        @mousedown.prevent
        @click="runCommand('italic')"
      >
        <PixelIcon name="italic" :size="18" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="note-tool"
        :class="{ 'is-active': active.underline }"
        :aria-label="t('note.underline')"
        :aria-pressed="active.underline"
        :title="t('note.underline')"
        @mousedown.prevent
        @click="runCommand('underline')"
      >
        <PixelIcon name="underline" :size="18" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="note-tool"
        :class="{ 'is-active': active.strike }"
        :aria-label="t('note.strike')"
        :aria-pressed="active.strike"
        :title="t('note.strike')"
        @mousedown.prevent
        @click="runCommand('strikeThrough')"
      >
        <PixelIcon name="strike" :size="18" aria-hidden="true" />
      </button>
      <span class="note-tool-divider" aria-hidden="true" />
      <button
        type="button"
        class="note-tool"
        :aria-label="t('note.draw')"
        :title="t('note.draw')"
        @mousedown.prevent
        @click="openDraw"
      >
        <PixelIcon name="pen" :size="18" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="note-tool"
        :aria-label="t('note.image')"
        :title="t('note.image')"
        @mousedown.prevent
        @click="pickImage"
      >
        <PixelIcon name="image" :size="18" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="note-tool"
        :class="{ 'is-active': paletteOpen }"
        :aria-label="t('note.color')"
        :aria-expanded="paletteOpen"
        :title="t('note.color')"
        @mousedown.prevent
        @click="paletteOpen = !paletteOpen"
      >
        <PixelIcon name="palette" :size="18" aria-hidden="true" />
      </button>
      <span class="note-tool-spacer" />
      <button
        v-if="closable"
        type="button"
        class="note-tool"
        :aria-label="t('common.close')"
        :title="t('common.close')"
        @mousedown.prevent
        @click="emit('close')"
      >
        <PixelIcon name="close" :size="18" aria-hidden="true" />
      </button>
      <button
        v-else
        type="button"
        class="note-tool"
        :aria-label="t('note.list')"
        :title="t('note.list')"
        @mousedown.prevent
        @click="emit('openList')"
      >
        <PixelIcon name="list" :size="18" aria-hidden="true" />
      </button>
    </div>

    <div
      v-if="paletteOpen"
      class="note-palette"
      @mouseleave="paletteOpen = false"
    >
      <button
        v-for="color in NOTE_COLORS"
        :key="color.id"
        type="button"
        class="note-swatch"
        :class="{ 'is-active': color.id === note.color }"
        :style="{ backgroundColor: color.bg }"
        :aria-label="t(`note.colorName.${color.id}`)"
        :title="t(`note.colorName.${color.id}`)"
        @click="applyColor(color.id)"
      />
    </div>

    <Teleport to="body">
      <div
        v-if="menu"
        ref="menuEl"
        class="note-ctx-menu"
        :style="{
          left: `${menuPos.left}px`,
          top: `${menuPos.top}px`,
          visibility: menuPlaced ? 'visible' : 'hidden',
        }"
        @mouseleave="closeMenu"
        @contextmenu.prevent
      >
        <template v-if="menuImage">
          <button
            type="button"
            class="note-ctx-item"
            @click="editImageInCanvas"
          >
            {{ t('note.editImage') }}
          </button>
        </template>
        <template v-else>
          <div class="note-ctx-colors">
            <button
              v-for="color in NOTE_COLORS"
              :key="color.id"
              type="button"
              class="note-swatch"
              :class="{ 'is-active': color.id === note.color }"
              :style="{ backgroundColor: color.bg }"
              :aria-label="t(`note.colorName.${color.id}`)"
              :title="t(`note.colorName.${color.id}`)"
              @click="applyColor(color.id)"
            />
          </div>
          <div class="note-ctx-divider" />
          <button type="button" class="note-ctx-item" @click="chooseList">
            {{ t('note.list') }}
          </button>
          <button
            type="button"
            class="note-ctx-item is-danger"
            @click="chooseRemove"
          >
            {{ t('note.delete') }}
          </button>
        </template>
      </div>
    </Teleport>

    <NoteDrawDialog
      :visible="drawOpen"
      :background="drawBackground"
      @close="closeDraw"
      @insert="onDrawInsert"
    />
  </div>
</template>

<style scoped>
.note-sheet {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  border-radius: 0;
  box-shadow: 0 10px 26px var(--ld-shadow);
}

.note-editor {
  flex: 1;
  min-height: 0;
  padding: var(--ld-space-26) var(--ld-space-28);
  overflow-y: auto;
  font-size: var(--ld-fs-reading);
  line-height: 1.72;
  overflow-wrap: anywhere;
  /* 保留粘贴文本里的换行，避免 500KB 文本被折成一段后触发超慢的行布局。 */
  white-space: pre-wrap;
  outline: none;
}

.note-editor.is-empty::before {
  content: attr(data-placeholder);
  color: currentColor;
  opacity: 0.42;
  pointer-events: none;
}

.note-editor :deep(img) {
  display: inline-block;
  max-width: calc(100% - 8px);
  height: auto;
  margin: 4px var(--ld-space-8) 4px 0;
  vertical-align: bottom;
  border-radius: var(--ld-radius);
}

.note-editor :deep(div),
.note-editor :deep(p) {
  min-height: 1em;
}

.note-image-frame {
  position: absolute;
  z-index: 9;
  pointer-events: none;
  outline: 2px solid var(--ld-accent);
  outline-offset: 0;
}

.note-image-handle {
  position: absolute;
  padding: 0;
  pointer-events: auto;
  background-color: var(--ld-surface);
  border: 2px solid var(--ld-accent);
  border-radius: 2px;
  touch-action: none;
}

.note-image-handle.is-e {
  top: 50%;
  right: -6px;
  width: 8px;
  height: 26px;
  transform: translateY(-50%);
  cursor: ew-resize;
}

.note-image-handle.is-se {
  right: -7px;
  bottom: -7px;
  width: 14px;
  height: 14px;
  cursor: nwse-resize;
}

.note-image-handle:focus-visible {
  outline: 2px solid var(--ld-ink);
  outline-offset: 2px;
}

.note-toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px var(--ld-space-10);
  border-top: 1px solid rgba(0, 0, 0, 0.12);
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

.note-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 28px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: calc(var(--ld-radius) / 2);
  color: currentColor;
  cursor: pointer;
  opacity: 0.8;
}

.note-tool :deep(.pxi) {
  background-color: currentColor;
}

.note-tool:hover,
.note-tool.is-active {
  background-color: rgba(0, 0, 0, 0.09);
  opacity: 1;
}

.note-tool-divider {
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background-color: currentColor;
  opacity: 0.22;
}

.note-tool-spacer {
  flex: 1;
}

.note-palette {
  position: absolute;
  bottom: 44px;
  left: 10px;
  z-index: 20;
  display: flex;
  gap: 6px;
  padding: var(--ld-space-8);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  box-shadow: 0 8px 22px var(--ld-shadow);
}

.note-swatch {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.16);
  border-radius: 50%;
  cursor: pointer;
}

.note-swatch.is-active {
  box-shadow:
    0 0 0 2px var(--ld-surface),
    0 0 0 4px var(--ld-ink);
}

.note-ctx-menu {
  position: fixed;
  z-index: 460;
  min-width: 168px;
  padding: 6px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  box-shadow: 0 12px 28px var(--ld-shadow);
}

.note-ctx-colors {
  display: flex;
  gap: 6px;
  padding: 4px 6px var(--ld-space-8);
}

.note-ctx-divider {
  height: 1px;
  margin: 2px 4px 4px;
  background-color: var(--ld-line);
}

.note-ctx-item {
  display: block;
  width: 100%;
  padding: 7px var(--ld-space-10);
  background: transparent;
  border: none;
  border-radius: calc(var(--ld-radius) / 2);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text);
  text-align: left;
  cursor: pointer;
}

.note-ctx-item:hover {
  background-color: var(--ld-hover);
}

.note-ctx-item.is-danger {
  color: var(--ld-danger-text);
}
</style>
