<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import {
  Compartment,
  EditorSelection,
  EditorState,
  type ChangeSpec,
  type Line,
} from '@codemirror/state';
import {
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { GFM } from '@lezer/markdown';
import { livePreview } from './livePreview';
import { useI18n } from '@/i18n';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** live = 行内实时渲染；source = 纯 Markdown 源码 */
    mode?: 'live' | 'source';
    placeholder?: string;
    ariaLabel?: string;
    autofocus?: boolean;
  }>(),
  {
    mode: 'live',
    placeholder: '',
    ariaLabel: '',
    autofocus: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  focus: [];
  blur: [];
}>();

const host = ref<HTMLElement | null>(null);
const modeCompartment = new Compartment();
let view: EditorView | null = null;
const { t } = useI18n();

const menu = ref<{ x: number; y: number } | null>(null);
const menuEl = ref<HTMLElement | null>(null);
const menuPos = ref({ left: 0, top: 0 });
const menuPlaced = ref(false);
const EDGE = 8;
let rightDownSelection: { from: number; to: number } | null = null;

function closeMenu(): void {
  menu.value = null;
}

async function openMenu(x: number, y: number): Promise<void> {
  menu.value = { x, y };
  menuPos.value = { left: x, top: y };
  menuPlaced.value = false;
  await nextTick();
  const el = menuEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const maxLeft = window.innerWidth - rect.width - EDGE;
  const maxTop = window.innerHeight - rect.height - EDGE;
  menuPos.value = {
    left: x > maxLeft ? Math.max(EDGE, x - rect.width) : Math.max(EDGE, x),
    top: Math.max(EDGE, Math.min(y, maxTop)),
  };
  menuPlaced.value = true;
}

/** 菜单开着时点别处就关；鼠标移出菜单本身也会关。 */
function onDocumentPointerDown(event: PointerEvent): void {
  if (menuEl.value?.contains(event.target as Node)) return;
  closeMenu();
}

watch(menu, (value) => {
  if (value)
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
  else document.removeEventListener('pointerdown', onDocumentPointerDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
});

function runAction(action: () => void): void {
  closeMenu();
  action();
  view?.focus();
}

/**
 * 给选区包上 Markdown 标记；再次点击会去掉标记。
 * 空选区时在光标处插入成对标记，光标落在中间。
 */
function toggleWrap(before: string, after = before): void {
  if (!view) return;
  const state = view.state;
  view.dispatch(
    state.changeByRange((range) => {
      const text = state.sliceDoc(range.from, range.to);
      // 选区本身包含了标记
      if (
        text.length >= before.length + after.length &&
        text.startsWith(before) &&
        text.endsWith(after)
      ) {
        const inner = text.slice(before.length, text.length - after.length);
        return {
          changes: { from: range.from, to: range.to, insert: inner },
          range: EditorSelection.range(range.from, range.from + inner.length),
        };
      }
      // 标记在选区两侧
      const left = state.sliceDoc(
        Math.max(0, range.from - before.length),
        range.from,
      );
      const right = state.sliceDoc(
        range.to,
        Math.min(state.doc.length, range.to + after.length),
      );
      if (left === before && right === after) {
        return {
          changes: [
            { from: range.from - before.length, to: range.from },
            { from: range.to, to: range.to + after.length },
          ],
          range: EditorSelection.range(
            range.from - before.length,
            range.to - before.length,
          ),
        };
      }
      return {
        changes: {
          from: range.from,
          to: range.to,
          insert: `${before}${text}${after}`,
        },
        range: EditorSelection.range(
          range.from + before.length,
          range.from + before.length + text.length,
        ),
      };
    }),
  );
}

/** 链接：选中文字包成 [文字](地址)，并把地址选中方便直接替换。 */
function insertLink(): void {
  if (!view) return;
  const state = view.state;
  const url = 'https://';
  const fallback = t('deck.cardEdit.fmtLinkText');
  view.dispatch(
    state.changeByRange((range) => {
      const text = state.sliceDoc(range.from, range.to) || fallback;
      const insert = `[${text}](${url})`;
      const urlFrom = range.from + text.length + 3;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.range(urlFrom, urlFrom + url.length),
      };
    }),
  );
}

/** 标题 / 列表 / 引用：给选区覆盖的每一行加行首前缀，已有前缀则去掉。 */
function toggleLinePrefix(prefix: string): void {
  if (!view) return;
  const state = view.state;
  view.dispatch(
    state.changeByRange((range) => {
      const first = state.doc.lineAt(range.from);
      const last = state.doc.lineAt(range.to);
      const lines: Line[] = [];
      for (let number = first.number; number <= last.number; number += 1) {
        lines.push(state.doc.line(number));
      }
      const allPrefixed = lines.every((line) => line.text.startsWith(prefix));
      const changes: ChangeSpec[] = lines.map((line) =>
        allPrefixed
          ? { from: line.from, to: line.from + prefix.length }
          : { from: line.from, insert: prefix },
      );
      return { changes, range };
    }),
  );
}

/** 去掉常见 Markdown 标记；没有选区时整理当前行。 */
function stripMarkdown(text: string): string {
  let out = text;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = out
      .replace(/^(\s*)(#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/gm, '$1')
      .replace(/!\[([^\]\n]*)\]\(([^)\n]+)\)/g, '$1')
      .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, '$1')
      .replace(/\{\{([^{}\n]+)\}\}/g, '$1')
      .replace(/==([^=\n]+)==/g, '$1')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/__([^_\n]+)__/g, '$1')
      .replace(/~~([^~\n]+)~~/g, '$1')
      .replace(/`([^`\n]+)`/g, '$1')
      .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, '$1$2')
      .replace(/(^|[^\w_])_([^_\n]+)_(?!_)/g, '$1$2');
    if (next === out) break;
    out = next;
  }
  return out;
}

function clearFormatting(): void {
  if (!view) return;
  const state = view.state;
  view.dispatch(
    state.changeByRange((range) => {
      const from =
        range.from === range.to
          ? state.doc.lineAt(range.from).from
          : range.from;
      const to =
        range.from === range.to ? state.doc.lineAt(range.to).to : range.to;
      const cleaned = stripMarkdown(state.sliceDoc(from, to));
      return {
        changes: { from, to, insert: cleaned },
        range: EditorSelection.range(from, from + cleaned.length),
      };
    }),
  );
}

interface FormatItem {
  id: string;
  label: string;
  run: () => void;
}

const inlineItems = computed<FormatItem[]>(() => [
  {
    id: 'bold',
    label: t('deck.cardEdit.fmtBold'),
    run: () => toggleWrap('**'),
  },
  {
    id: 'italic',
    label: t('deck.cardEdit.fmtItalic'),
    run: () => toggleWrap('*'),
  },
  {
    id: 'strike',
    label: t('deck.cardEdit.fmtStrike'),
    run: () => toggleWrap('~~'),
  },
  {
    id: 'highlight',
    label: t('deck.cardEdit.toolHighlight'),
    run: () => toggleWrap('=='),
  },
  {
    id: 'code',
    label: t('deck.cardEdit.fmtCode'),
    run: () => toggleWrap('`'),
  },
  {
    id: 'cloze',
    label: t('deck.cardEdit.toolCloze'),
    run: () => toggleWrap('{{', '}}'),
  },
]);

const blockItems = computed<FormatItem[]>(() => [
  {
    id: 'heading',
    label: t('deck.cardEdit.fmtHeading'),
    run: () => toggleLinePrefix('## '),
  },
  {
    id: 'list',
    label: t('deck.cardEdit.fmtList'),
    run: () => toggleLinePrefix('- '),
  },
  {
    id: 'quote',
    label: t('deck.cardEdit.fmtQuote'),
    run: () => toggleLinePrefix('> '),
  },
]);

const miscItems = computed<FormatItem[]>(() => [
  { id: 'link', label: t('deck.cardEdit.fmtLink'), run: insertLink },
  {
    id: 'clear',
    label: t('deck.cardEdit.fmtClear'),
    run: clearFormatting,
  },
]);

const theme = EditorView.theme({
  '&': {
    width: '100%',
    height: '100%',
    fontSize: 'var(--ld-fs-body)',
    color: 'var(--ld-ink)',
    backgroundColor: 'transparent',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'inherit',
    lineHeight: '1.75',
  },
  '.cm-content': {
    minHeight: '100%',
    padding: '0',
    caretColor: 'var(--ld-ink)',
  },
  '.cm-line': { padding: '0' },
  '.cm-placeholder': { color: 'var(--ld-faint)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ld-ink)' },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection':
    {
      backgroundColor: 'var(--ld-accent-soft)',
    },
  '.cm-md-strong': { fontWeight: '700' },
  '.cm-md-em': { fontStyle: 'italic' },
  '.cm-md-strike': { textDecoration: 'line-through' },
  '.cm-md-code': {
    padding: '0 3px',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: '0.92em',
    backgroundColor: 'var(--ld-bg-alt)',
    borderRadius: '2px',
  },
  '.cm-md-link': {
    color: 'var(--ld-accent-deep)',
    textDecoration: 'underline',
  },
  '.cm-md-highlight': {
    padding: '0 2px',
    backgroundColor: 'var(--ld-accent-soft)',
  },
  '.cm-md-cloze': {
    fontWeight: '700',
    color: 'var(--ld-accent-deep)',
    textDecoration: 'underline dotted',
  },
  '.cm-md-h1': { fontSize: 'var(--ld-fs-md-1)', fontWeight: '700' },
  '.cm-md-h2': { fontSize: 'var(--ld-fs-md-2)', fontWeight: '700' },
  '.cm-md-h3': { fontSize: 'var(--ld-fs-md-3)', fontWeight: '700' },
  '.cm-md-h4': { fontSize: 'var(--ld-fs-md-4)', fontWeight: '700' },
  '.cm-md-h5': { fontSize: 'var(--ld-fs-md-5)', fontWeight: '700' },
  '.cm-md-h6': { fontSize: 'var(--ld-fs-md-6)', fontWeight: '700' },
  '.cm-md-quote': {
    paddingLeft: 'var(--ld-space-10)',
    color: 'var(--ld-muted)',
    borderLeft: '3px solid var(--ld-accent)',
  },
  '.cm-md-codeblock': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 'var(--ld-fs-caption)',
    backgroundColor: 'var(--ld-bg-alt)',
  },
  '.cm-md-answer-line': {
    color: 'var(--ld-muted)',
    background:
      'linear-gradient(to bottom, var(--ld-line) 0 1px, transparent 1px)',
  },
  '.cm-md-image': {
    display: 'inline-block',
    maxWidth: '100%',
    maxHeight: '260px',
    verticalAlign: 'middle',
    borderRadius: 'var(--ld-radius)',
  },
});

function modeExtension(mode: 'live' | 'source') {
  return mode === 'live' ? livePreview() : [];
}

onMounted(() => {
  if (!host.value) return;
  const state = EditorState.create({
    doc: props.modelValue,
    extensions: [
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      EditorView.lineWrapping,
      markdown({ extensions: [GFM] }),
      theme,
      cmPlaceholder(props.placeholder),
      modeCompartment.of(modeExtension(props.mode)),
      EditorView.contentAttributes.of({
        'aria-label': props.ariaLabel,
        ...(props.autofocus ? { 'data-autofocus': '' } : {}),
      }),
      EditorView.domEventHandlers({
        mousedown: (event, currentView) => {
          // 右键按下时会先收掉选区，这里先记下来，contextmenu 时恢复。
          if (event.button !== 2) {
            rightDownSelection = null;
            return false;
          }
          const selection = currentView.state.selection.main;
          rightDownSelection = selection.empty
            ? null
            : { from: selection.from, to: selection.to };
          return false;
        },
        contextmenu: (event, currentView) => {
          event.preventDefault();
          const pos = currentView.posAtCoords({
            x: event.clientX,
            y: event.clientY,
          });
          const saved = rightDownSelection;
          rightDownSelection = null;
          // 在选区里右击：恢复并保留选区；在选区外右击：光标落到点击处。
          if (saved && pos !== null && pos >= saved.from && pos <= saved.to) {
            currentView.dispatch({
              selection: EditorSelection.range(saved.from, saved.to),
            });
          } else if (pos !== null) {
            currentView.dispatch({ selection: EditorSelection.cursor(pos) });
          }
          currentView.focus();
          void openMenu(event.clientX, event.clientY);
          return true;
        },
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          emit('update:modelValue', update.state.doc.toString());
        }
        if (update.focusChanged) {
          if (update.view.hasFocus) emit('focus');
          else emit('blur');
        }
      }),
    ],
  });
  view = new EditorView({ state, parent: host.value });
  view.scrollDOM.addEventListener('scroll', closeMenu, { passive: true });
  if (props.autofocus) view.focus();
});

onBeforeUnmount(() => {
  view?.scrollDOM.removeEventListener('scroll', closeMenu);
  view?.destroy();
  view = null;
});

watch(
  () => props.modelValue,
  (value) => {
    if (!view) return;
    if (view.state.doc.toString() === value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
    });
  },
);

watch(
  () => props.mode,
  (mode) => {
    view?.dispatch({
      effects: modeCompartment.reconfigure(modeExtension(mode)),
    });
  },
);

/** 在光标处插入文本；工具栏按钮共用。 */
function insert(text: string): void {
  if (!view) return;
  view.dispatch(view.state.replaceSelection(text));
  view.focus();
}

function focus(): void {
  view?.focus();
}

defineExpose({ insert, focus });
</script>

<template>
  <div ref="host" class="markdown-editor" />
  <Teleport to="body">
    <div
      v-if="menu"
      ref="menuEl"
      class="ctx-menu md-format-menu"
      :style="{
        left: `${menuPos.left}px`,
        top: `${menuPos.top}px`,
        visibility: menuPlaced ? 'visible' : 'hidden',
      }"
      @mousedown.prevent
      @mouseleave="closeMenu"
      @contextmenu.prevent
    >
      <button
        v-for="item in inlineItems"
        :key="item.id"
        type="button"
        class="ctx-item md-format-item"
        @click="runAction(item.run)"
      >
        {{ item.label }}
      </button>
      <div class="ctx-divider md-format-divider" />
      <button
        v-for="item in blockItems"
        :key="item.id"
        type="button"
        class="ctx-item md-format-item"
        @click="runAction(item.run)"
      >
        {{ item.label }}
      </button>
      <div class="ctx-divider md-format-divider" />
      <button
        v-for="item in miscItems"
        :key="item.id"
        type="button"
        class="ctx-item md-format-item"
        @click="runAction(item.run)"
      >
        {{ item.label }}
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.markdown-editor {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.markdown-editor :deep(.cm-editor) {
  flex: 1;
  min-width: 0;
}

/* 右键格式菜单：两列排布，缩减高度；超出视口时可滚动。 */
.md-format-menu {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  min-width: 200px;
  max-height: calc(100vh - 16px);
  overflow-y: auto;
}

.md-format-item {
  width: auto;
  text-align: left;
}

.md-format-divider {
  grid-column: 1 / -1;
}
</style>
