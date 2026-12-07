<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import LdToast from '@/components/LdToast.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useToast } from '@/composables/useToast';
import { reloadTaskTags } from '@/composables/useTaskTags';
import { isTauri } from '@/platform/notification';
import { notifyQuestsChanged } from '@/platform/questSync';
import { readWebDavConfig, runWebDavSync } from '@/platform/syncClient';
import { syncErrorText, syncResultText } from '@/platform/syncMessages';
import { useQuestStore } from '@/stores/quest';
import { useDeckStore } from '@/stores/deck';
import { useMottoStore } from '@/stores/motto';
import { useI18n } from '@/i18n';

const { t } = useI18n();
const { toast, showToast } = useToast(2400);
const quest = useQuestStore();
const deckStore = useDeckStore();
const motto = useMottoStore();
const desktop = isTauri();
const maximized = ref(false);
const syncing = ref(false);
const syncConfigured = ref(false);
let unlisten: (() => void) | null = null;

const syncLabel = computed(() => {
  if (syncing.value) return t('shell.syncing');
  return syncConfigured.value ? t('shell.sync') : t('shell.syncUnconfigured');
});

function refreshSyncConfigured(): void {
  const config = readWebDavConfig();
  syncConfigured.value = Boolean(
    config.server && config.username && config.password,
  );
}

async function syncNow(): Promise<void> {
  if (!desktop || syncing.value) return;
  const config = readWebDavConfig();
  if (!config.server || !config.username || !config.password) {
    showToast(t('shell.syncConfigureFirst'));
    return;
  }

  syncing.value = true;
  showToast(t('shell.syncing'));
  try {
    const result = await runWebDavSync();
    try {
      await Promise.all([
        quest.refresh(),
        deckStore.loadDecks(),
        reloadTaskTags(),
      ]);
    } catch {
      // 同步已经成功，页面刷新失败不影响结果
    }
    void notifyQuestsChanged('settings').catch(() => {});
    window.dispatchEvent(new Event('listdungeon-sync-completed'));
    showToast(syncResultText(result));
  } catch (error) {
    showToast(
      t('shell.syncFailed', {
        error: syncErrorText(error),
      }),
    );
  } finally {
    syncing.value = false;
    refreshSyncConfigured();
  }
}

function onSyncConfigChanged(): void {
  refreshSyncConfigured();
}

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
  refreshSyncConfigured();
  window.addEventListener('focus', onSyncConfigChanged);
  window.addEventListener(
    'listdungeon-sync-config-changed',
    onSyncConfigChanged,
  );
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
  window.removeEventListener('focus', onSyncConfigChanged);
  window.removeEventListener(
    'listdungeon-sync-config-changed',
    onSyncConfigChanged,
  );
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

    <div class="titlebar-motto" aria-live="off">{{ motto.text }}</div>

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
        class="window-btn titlebar-sync"
        :class="{ 'is-unconfigured': !syncConfigured, 'is-busy': syncing }"
        :aria-label="syncLabel"
        :title="syncLabel"
        :disabled="syncing"
        @click.stop="syncNow"
      >
        <span class="titlebar-sync-icon">
          <PixelIcon
            name="sync"
            :size="16"
            :tone="syncConfigured ? 'soft' : 'warn'"
          />
          <span
            v-if="!syncConfigured"
            class="titlebar-sync-dot"
            aria-hidden="true"
          />
        </span>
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

    <LdToast v-if="toast" :text="toast.text" />
  </header>
</template>

<style scoped>
.titlebar {
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  height: 34px;
  padding-left: var(--ld-space-8);
  background-color: var(--ld-panel);
  border-bottom: var(--ld-stroke-w) solid var(--ld-stroke);
  user-select: none;
  -webkit-user-select: none;
}

.titlebar-brand {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
  min-width: 0;
  padding: 0 var(--ld-space-8) 0 2px;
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

.titlebar-motto {
  position: absolute;
  top: 50%;
  left: 50%;
  max-width: min(56ch, calc(100% - 440px));
  overflow: hidden;
  font-size: var(--ld-fs-caption);
  line-height: 1;
  color: var(--ld-text-soft);
  white-space: nowrap;
  text-overflow: ellipsis;
  pointer-events: none;
  transform: translate(-50%, -50%);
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

.titlebar-sync {
  position: relative;
}

.titlebar-sync.is-unconfigured:hover {
  background-color: var(--ld-hover);
}

.titlebar-sync:disabled {
  cursor: default;
  opacity: 0.7;
}

.titlebar-sync-icon {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.titlebar-sync-dot {
  position: absolute;
  top: -1px;
  right: -3px;
  width: 5px;
  height: 5px;
  background-color: var(--ld-warn);
  border: 1px solid var(--ld-panel);
  border-radius: 999px;
}

.titlebar-sync.is-busy :deep(.pxi) {
  animation: titlebar-sync-spin 1.1s linear infinite;
}

@keyframes titlebar-sync-spin {
  to {
    transform: rotate(360deg);
  }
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
