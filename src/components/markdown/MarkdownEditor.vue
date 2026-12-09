<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Compartment, EditorState } from '@codemirror/state';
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
  if (props.autofocus) view.focus();
});

onBeforeUnmount(() => {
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
</style>
