<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { noteColorSpec } from '@/domain/note';
import { useI18n } from '@/i18n';
import { isTauriRuntime } from '@/platform/env';
import {
  applyNoteWidgetPinned,
  currentNoteWidgetLabel,
  readNoteWidgetPinned,
} from '@/platform/noteWidget';

const props = defineProps<{ noteColor?: string | null }>();

const { t } = useI18n();
const desktop = isTauriRuntime();
const pinned = ref(true);
const maximized = ref(false);
let windowLabel = '';
let unlisten: (() => void) | null = null;

const titlebarStyle = computed(() => {
  if (!props.noteColor) return undefined;
  const spec = noteColorSpec(props.noteColor);
  return {
    backgroundColor: spec.bg,
    color: spec.ink,
  };
});

async function currentWindow() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow();
}

async function refreshMaximized(): Promise<void> {
  if (!desktop) return;
  try {
    const win = await currentWindow();
    maximized.value = await win.isMaximized();
  } catch {
    // 窗口销毁时忽略
  }
}

async function togglePin(): Promise<void> {
  pinned.value = !pinned.value;
  if (!windowLabel) return;
  await applyNoteWidgetPinned(windowLabel, pinned.value);
}

async function minimize(): Promise<void> {
  if (!desktop) return;
  try {
    await (await currentWindow()).minimize();
  } catch {
    // 忽略
  }
}

async function toggleMaximize(): Promise<void> {
  if (!desktop) return;
  try {
    await (await currentWindow()).toggleMaximize();
    await refreshMaximized();
  } catch {
    // 忽略
  }
}

async function close(): Promise<void> {
  if (!desktop) return;
  try {
    await (await currentWindow()).close();
  } catch {
    // 忽略
  }
}

onMounted(async () => {
  windowLabel = await currentNoteWidgetLabel();
  pinned.value = readNoteWidgetPinned(windowLabel);
  await applyNoteWidgetPinned(windowLabel, pinned.value);
  if (!desktop) return;
  try {
    const win = await currentWindow();
    maximized.value = await win.isMaximized();
    unlisten = await win.onResized(() => {
      void refreshMaximized();
    });
  } catch {
    // 浏览器预览或窗口未就绪
  }
});

onUnmounted(() => {
  unlisten?.();
  unlisten = null;
});
</script>

<template>
  <header class="note-titlebar" :style="titlebarStyle" data-tauri-drag-region>
    <div class="note-titlebar-drag" data-tauri-drag-region />

    <div class="note-window-controls">
      <button
        type="button"
        class="note-window-btn is-pin"
        :class="{ 'is-active': pinned }"
        :aria-label="pinned ? t('note.unpin') : t('note.pin')"
        :aria-pressed="pinned"
        :title="pinned ? t('note.unpin') : t('note.pin')"
        @click.stop="togglePin"
      >
        <PixelIcon name="pin" :size="15" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="note-window-btn"
        :aria-label="t('shell.minimize')"
        :title="t('shell.minimize')"
        @click.stop="minimize"
      >
        <span class="note-win-glyph is-minimize" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="note-window-btn"
        :aria-label="maximized ? t('shell.restore') : t('shell.maximize')"
        :title="maximized ? t('shell.restore') : t('shell.maximize')"
        @click.stop="toggleMaximize"
      >
        <span
          class="note-win-glyph"
          :class="maximized ? 'is-restore' : 'is-maximize'"
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        class="note-window-btn is-close"
        :aria-label="t('shell.close')"
        :title="t('shell.close')"
        @click.stop="close"
      >
        <span class="note-win-glyph is-close" aria-hidden="true" />
      </button>
    </div>
  </header>
</template>

<style scoped>
.note-titlebar {
  display: flex;
  flex: none;
  align-items: center;
  height: 34px;
  padding-left: 6px;
  background-color: var(--ld-panel);
  color: var(--ld-ink);
  user-select: none;
  -webkit-user-select: none;
}

.note-titlebar-drag {
  flex: 1;
  align-self: stretch;
  min-width: 12px;
}

.note-window-controls {
  display: flex;
  flex: none;
  align-self: stretch;
}

.note-window-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 100%;
  padding: 0;
  background: transparent;
  border: 0;
  color: inherit;
  opacity: 0.72;
  cursor: pointer;
}

.note-window-btn :deep(.pxi) {
  background-color: currentColor;
}

.note-window-btn:hover {
  background-color: rgba(0, 0, 0, 0.08);
  opacity: 1;
}

.note-window-btn:active {
  background-color: rgba(0, 0, 0, 0.14);
  opacity: 1;
}

.note-window-btn.is-pin.is-active {
  background-color: rgba(0, 0, 0, 0.1);
  opacity: 1;
}

.note-window-btn.is-close:hover {
  background-color: var(--ld-danger);
  color: var(--ld-on-danger);
  opacity: 1;
}

.note-window-btn.is-close:active {
  background-color: var(--ld-danger);
  color: var(--ld-on-danger);
  opacity: 1;
}

.note-win-glyph {
  position: relative;
  display: block;
  width: 10px;
  height: 10px;
}

.note-win-glyph.is-minimize::before {
  content: '';
  position: absolute;
  right: 0;
  bottom: 2px;
  left: 0;
  height: 1px;
  background-color: currentColor;
}

.note-win-glyph.is-maximize::before {
  content: '';
  position: absolute;
  inset: 1px;
  border: 1px solid currentColor;
}

.note-win-glyph.is-restore::before,
.note-win-glyph.is-restore::after {
  content: '';
  position: absolute;
  width: 7px;
  height: 7px;
  border: 1px solid currentColor;
  background-color: transparent;
}

.note-win-glyph.is-restore::before {
  top: 0;
  right: 0;
}

.note-win-glyph.is-restore::after {
  bottom: 0;
  left: 0;
}

.note-win-glyph.is-close::before,
.note-win-glyph.is-close::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 11px;
  height: 1px;
  background-color: currentColor;
}

.note-win-glyph.is-close::before {
  transform: translate(-50%, -50%) rotate(45deg);
}

.note-win-glyph.is-close::after {
  transform: translate(-50%, -50%) rotate(-45deg);
}
</style>
