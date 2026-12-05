<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { isTauri } from '@/platform/notification';
import { useI18n } from '@/i18n';

const { t } = useI18n();
const desktop = isTauri();
const maximized = ref(false);
let unlisten: (() => void) | null = null;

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
  <header class="titlebar" data-tauri-drag-region>
    <div class="titlebar-brand" data-tauri-drag-region>
      <img
        class="titlebar-logo"
        src="/app-icon.png"
        alt=""
        width="22"
        height="22"
        draggable="false"
        aria-hidden="true"
      />
      <span class="titlebar-name" data-tauri-drag-region>ListDungeon</span>
    </div>

    <div class="titlebar-drag" data-tauri-drag-region />

    <div v-if="desktop" class="window-controls">
      <button
        type="button"
        class="window-btn"
        :aria-label="t('shell.minimize')"
        :title="t('shell.minimize')"
        @click.stop="minimize"
      >
        <span class="win-glyph is-minimize" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="window-btn"
        :aria-label="maximized ? t('shell.restore') : t('shell.maximize')"
        :title="maximized ? t('shell.restore') : t('shell.maximize')"
        @click.stop="toggleMaximize"
      >
        <span
          class="win-glyph"
          :class="maximized ? 'is-restore' : 'is-maximize'"
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        class="window-btn is-close"
        :aria-label="t('shell.close')"
        :title="t('shell.closeToTray')"
        @click.stop="close"
      >
        <span class="win-glyph is-close" aria-hidden="true" />
      </button>
    </div>
  </header>
</template>

<style scoped>
.titlebar {
  display: flex;
  flex: none;
  align-items: center;
  height: 34px;
  padding-left: 8px;
  background-color: var(--ld-panel);
  border-bottom: var(--ld-stroke-w) solid var(--ld-stroke);
  user-select: none;
  -webkit-user-select: none;
}

.titlebar-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0 8px 0 2px;
}

.titlebar-logo {
  flex: none;
  width: 22px;
  height: 22px;
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  object-fit: cover;
}

.titlebar-name {
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  letter-spacing: 0.5px;
  color: var(--ld-ink);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.titlebar-drag {
  flex: 1;
  align-self: stretch;
  min-width: 16px;
}

.window-controls {
  display: flex;
  flex: none;
  align-self: stretch;
}

.window-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 100%;
  padding: 0;
  background: transparent;
  border: 0;
  border-left: 1px solid var(--ld-line);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.window-btn:hover {
  background-color: var(--ld-hover);
  color: var(--ld-ink);
}

.window-btn:active {
  background-color: var(--ld-accent);
  color: var(--ld-on-accent);
}

.window-btn.is-close:hover {
  background-color: var(--ld-danger);
  color: var(--ld-on-danger);
}

.window-btn.is-close:active {
  background-color: var(--ld-danger);
  color: var(--ld-on-danger);
}

.win-glyph {
  position: relative;
  display: block;
  width: 10px;
  height: 10px;
}

.win-glyph.is-minimize::before {
  content: '';
  position: absolute;
  right: 0;
  bottom: 2px;
  left: 0;
  height: 1px;
  background-color: currentColor;
}

.win-glyph.is-maximize::before {
  content: '';
  position: absolute;
  inset: 1px;
  border: 1px solid currentColor;
}

.win-glyph.is-restore::before,
.win-glyph.is-restore::after {
  content: '';
  position: absolute;
  width: 7px;
  height: 7px;
  border: 1px solid currentColor;
  background-color: transparent;
}

.win-glyph.is-restore::before {
  top: 0;
  right: 0;
}

.win-glyph.is-restore::after {
  bottom: 0;
  left: 0;
}

.win-glyph.is-close::before,
.win-glyph.is-close::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 11px;
  height: 1px;
  background-color: currentColor;
}

.win-glyph.is-close::before {
  transform: translate(-50%, -50%) rotate(45deg);
}

.win-glyph.is-close::after {
  transform: translate(-50%, -50%) rotate(-45deg);
}
</style>
