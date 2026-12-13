<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import AppSidebar from '@/components/AppSidebar.vue';
import AppTitleBar from '@/components/AppTitleBar.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import LevelUpDialog from '@/components/LevelUpDialog.vue';
import { useThemeStore } from '@/stores/theme';
import { usePersonalizationStore } from '@/stores/personalization';
import { useFocusStore } from '@/stores/focus';
import { useQuestStore } from '@/stores/quest';
import { useReviewStore } from '@/stores/review';
import { useDeckStore } from '@/stores/deck';
import { useNoteStore } from '@/stores/note';
import { getDatabase, databaseFatalMessage } from '@/platform/db';
import {
  initReminderChannel,
  onReminderClick,
  syncReminders,
} from '@/platform/reminder';
import { resetSceneryForLaunch } from '@/platform/scenery';
import { confirmModal, notifyModal } from '@/platform/confirm';
import {
  checkForUpdate,
  getUpdateEndpoint,
  installUpdate,
} from '@/platform/update';
import {
  listenOpenFocus,
  listenOpenTask,
  listenQuestsChanged,
  notifyQuestsChanged,
} from '@/platform/questSync';
import { listenOpenNote } from '@/platform/noteSync';
import {
  listenFocusCommand,
  type FocusCommandPayload,
} from '@/platform/focusSync';
import { completeFocusTask } from '@/platform/focusTask';
import { parseTaskTags } from '@/domain/taskMeta';
import { reloadTaskTags } from '@/composables/useTaskTags';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { applyShellTexts } from '@/platform/shellTexts';
import { useFeatureFlags } from '@/platform/features';
import { initAiApi } from '@/platform/aiApi';
import { initAiCoachKey } from '@/platform/aiCoachPrefs';

const theme = useThemeStore();
const personalization = usePersonalizationStore();
const focus = useFocusStore();
const quest = useQuestStore();
const review = useReviewStore();
const deckStore = useDeckStore();
const note = useNoteStore();
const router = useRouter();
const route = useRoute();
const { t, locale: appLocale } = useI18n();
const { labels, showXp } = useUiMode();
const { notesEnabled } = useFeatureFlags();

const themeClass = computed(() => theme.themeClass);
const immersive = computed(() => route.path === '/focus');
const backgroundStyle = computed(() => {
  const asset = personalization.background;
  if (!asset) return null;
  return {
    backgroundImage: `url("${asset.dataUrl}")`,
    opacity: String(personalization.backgroundOpacity / 100),
  };
});

const pageTitle = computed(() => {
  switch (route.name) {
    case 'quests':
      return labels.value.questsNav;
    case 'notes':
      return t('note.title');
    case 'decks':
      return labels.value.decksNav;
    case 'deck-favorites':
      return t('shell.page.decksFavorites');
    case 'deck-builtin':
      return t('shell.page.decksBuiltin');
    case 'review':
      return labels.value.reviewNav;
    case 'growth':
      return labels.value.growthNav;
    case 'settings':
      return labels.value.settingsNav;
    case 'focus':
      return t('shell.page.focus');
    default:
      return 'ListDungeon';
  }
});

watch(
  pageTitle,
  (title) => {
    document.title = title === 'ListDungeon' ? title : `${title} · ListDungeon`;
  },
  { immediate: true },
);

watch(
  [appLocale, () => labels.value.reminderTitle],
  () => {
    void applyShellTexts();
  },
  { immediate: true },
);

const questLevelUp = computed(() => quest.levelUp);
const reviewLevelUp = computed(() => review.levelUp);

// 普通模式不展示等级提升；切回来时也不要补弹旧提示。
watch(showXp, (enabled) => {
  if (enabled) return;
  quest.dismissLevelUp();
  review.dismissLevelUp();
});

// 关闭便签功能后，正停在便签页的窗口退回任务页。
watch(notesEnabled, (enabled) => {
  if (!enabled && route.path.startsWith('/notes')) {
    void router.replace('/quests');
  }
});

async function refreshReminders(): Promise<void> {
  try {
    const db = await getDatabase();
    await syncReminders(db);
  } catch (error) {
    console.warn('[ListDungeon] 提醒同步失败', error);
  }
}

let launchUpdateChecked = false;
let updateTimer: ReturnType<typeof setTimeout> | undefined;

async function checkUpdatesOnLaunch(): Promise<void> {
  if (launchUpdateChecked || !getUpdateEndpoint()) return;
  if (document.visibilityState !== 'visible') return;
  launchUpdateChecked = true;
  try {
    const info = await checkForUpdate();
    if (!info) return;
    const ok = await confirmModal({
      title: t('platform.updateAvailable'),
      content: `${t('platform.updateBody', {
        current: info.currentVersion,
        latest: info.version,
      })}${info.notes ? `\n\n${info.notes}` : ''}`,
      confirmText: t('platform.downloadInstall'),
    });
    if (ok) await installUpdate();
  } catch (error) {
    console.warn('[ListDungeon] 自动检查更新失败', error);
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState !== 'visible') return;
  focus.syncNow();
  void refreshReminders();
  if (aiPendingScopes.size > 0) scheduleAiRefresh();
  if (!launchUpdateChecked) {
    updateTimer = setTimeout(() => {
      void checkUpdatesOnLaunch();
    }, 1500);
  }
}

let unsubscribeReminder: (() => void) | null = null;
let unsubscribeQuests: (() => void) | null = null;
let unsubscribeOpenTask: (() => void) | null = null;
let unsubscribeOpenNote: (() => void) | null = null;
let unsubscribeOpenFocus: (() => void) | null = null;
let unsubscribeFocusCommand: (() => void) | null = null;

/** 桌面专注组件和全局快捷键发来的命令；主窗口持有唯一的计时 store。 */
async function runFocusCommand(payload: FocusCommandPayload): Promise<void> {
  const { command, minutes, taskId, taskTitle, tags } = payload;
  if (command === 'start') {
    if (focus.active) return;
    const duration = Math.max(1, Math.min(180, Math.round(minutes ?? 25)));
    await focus.start({
      taskId: taskId ?? null,
      taskTitle: taskTitle || t('shell.freeFocus'),
      tags: tags ?? [],
      mode: 'countdown',
      plannedMs: duration * 60_000,
    });
    return;
  }
  if (!focus.active) return;
  if (command === 'toggle') {
    if (focus.running) focus.pause();
    else focus.resume();
    return;
  }
  if (command === 'switch') {
    if (focus.phase !== 'work' || taskId === undefined) return;
    await focus.switchTask({
      taskId,
      taskTitle: taskTitle || t('shell.freeFocus'),
      tags: tags ?? [],
    });
    return;
  }
  if (command === 'complete') {
    if (focus.phase !== 'work' || !focus.active.taskId) return;
    if (taskId !== undefined && taskId !== focus.active.taskId) return;
    const result = await completeFocusTask(focus.active.taskId);
    if (result.status === 'not_due') return;
    await focus.finishWork('manual');
    void quest.refresh().catch(() => {});
    return;
  }
  if (focus.phase === 'break') {
    await focus.skipBreak();
    return;
  }
  if (command === 'break') {
    await focus.startBreak();
    return;
  }
  await focus.finishWork('manual');
}

/** 任务数据一变就广播给桌面悬浮窗；只比对轻量签名，避免整表深比较。 */
const questSignature = computed(() =>
  quest.tasks
    .map((task) => `${task.id}:${task.status}:${task.updated_at}`)
    .join('|'),
);

watch(questSignature, () => {
  void notifyQuestsChanged('main').catch(() => {});
});

/**
 * 任务改名/改标签后，把计时器里保存的展示信息同步过去。
 * 悬浮窗专注页读的是计时器快照，不跟任务表实时联动。
 */
watch(
  () => {
    const taskId = focus.active?.taskId;
    if (!taskId) return null;
    return quest.tasks.find((task) => task.id === taskId) ?? null;
  },
  (task) => {
    const active = focus.active;
    if (!active || !task) return;
    const tags = parseTaskTags(task.tags);
    const sameTags =
      tags.length === active.tags.length &&
      tags.every((tag, index) => tag === active.tags[index]);
    if (task.title === active.taskTitle && sameTags) return;
    void focus.retitleActive({
      taskId: task.id,
      taskTitle: task.title,
      tags,
    });
  },
);

/** 本地 AI 接口改完数据后刷新对应 store，避免界面停留在旧内容。 */
type AiDataScope = 'tasks' | 'tags' | 'notes' | 'decks';

/**
 * AI 助手往往在一轮对话里连续调用很多次接口。
 * 如果每次写入都整表重读，主线程会被反复占满，用户切页/点击就会卡。
 * 这里把短时间内的变更合并成一次刷新，并限制刷新频率。
 */
const AI_REFRESH_DEBOUNCE = 150;
const AI_REFRESH_MIN_INTERVAL = 900;
const aiPendingScopes = new Set<AiDataScope>();
let aiRefreshTimer: ReturnType<typeof setTimeout> | undefined;
let aiRefreshRunning = false;
let aiRefreshAgain = false;
let aiLastRefreshAt = 0;

function onAiDataChanged(event: Event): void {
  const scope = (event as CustomEvent<{ scope?: string }>).detail?.scope;
  aiPendingScopes.add(
    scope === 'notes' || scope === 'decks' || scope === 'tags'
      ? scope
      : 'tasks',
  );
  scheduleAiRefresh();
}

function scheduleAiRefresh(): void {
  if (aiRefreshTimer) return;
  const sinceLast = Date.now() - aiLastRefreshAt;
  const delay =
    sinceLast >= AI_REFRESH_MIN_INTERVAL
      ? AI_REFRESH_DEBOUNCE
      : AI_REFRESH_MIN_INTERVAL - sinceLast;
  aiRefreshTimer = setTimeout(() => {
    aiRefreshTimer = undefined;
    void flushAiRefresh();
  }, delay);
}

async function flushAiRefresh(): Promise<void> {
  if (aiRefreshRunning) {
    aiRefreshAgain = true;
    return;
  }
  // 窗口最小化/被遮挡时先不刷，等回到前台一次性对齐，避免恢复画面时集中卡顿。
  if (document.visibilityState !== 'visible' || aiPendingScopes.size === 0) {
    return;
  }

  const scopes = new Set(aiPendingScopes);
  aiPendingScopes.clear();
  aiRefreshRunning = true;
  try {
    if (scopes.has('notes')) await note.refresh();
    if (scopes.has('decks')) {
      await deckStore.loadDecks();
      if (deckStore.deck) await deckStore.loadDeck(deckStore.deck.id);
    }
    if (scopes.has('tasks') || scopes.has('tags')) {
      await quest.refresh().catch(() => {});
      await reloadTaskTags();
    }
  } catch (error) {
    // 单个 store 刷新失败不影响后续事件，下次变更还会再试。
    console.warn('[ListDungeon] AI 数据刷新失败', error);
  } finally {
    aiLastRefreshAt = Date.now();
    aiRefreshRunning = false;
    if (aiRefreshAgain || aiPendingScopes.size > 0) {
      aiRefreshAgain = false;
      scheduleAiRefresh();
    }
  }
}

onMounted(() => {
  void getDatabase().catch((errorValue) => {
    const message = databaseFatalMessage(errorValue);
    if (message) void notifyModal(message.title, message.body);
  });
  theme.syncChrome();
  void personalization.init();
  resetSceneryForLaunch();
  initReminderChannel();
  void focus.init();
  void quest.init();
  void deckStore.loadDecks();
  void refreshReminders();
  void initAiApi();
  void initAiCoachKey();
  window.addEventListener('listdungeon-ai-data-changed', onAiDataChanged);

  void listenQuestsChanged('main', () => {
    void quest.refresh().catch(() => {});
    void reloadTaskTags();
  }).then((unlisten) => {
    unsubscribeQuests = unlisten;
  });

  void listenOpenTask((taskId) => {
    void router.push({ path: '/quests', query: { task: taskId } });
  }).then((unlisten) => {
    unsubscribeOpenTask = unlisten;
  });

  void listenOpenNote((noteId) => {
    void router.push({ path: '/notes', query: { note: noteId } });
  }).then((unlisten) => {
    unsubscribeOpenNote = unlisten;
  });

  void listenOpenFocus(() => {
    void router.push('/focus');
  }).then((unlisten) => {
    unsubscribeOpenFocus = unlisten;
  });

  void listenFocusCommand((payload) => {
    void runFocusCommand(payload).catch(() => {});
  }).then((unlisten) => {
    unsubscribeFocusCommand = unlisten;
  });

  unsubscribeReminder = onReminderClick((task) => {
    if (!task.id || document.visibilityState !== 'visible') return;
    void router.push({ path: '/quests', query: { task: task.id } });
  });
  document.addEventListener('visibilitychange', onVisibilityChange);
  updateTimer = setTimeout(() => {
    void checkUpdatesOnLaunch();
  }, 4000);
});

onUnmounted(() => {
  window.removeEventListener('listdungeon-ai-data-changed', onAiDataChanged);
  if (aiRefreshTimer) {
    clearTimeout(aiRefreshTimer);
    aiRefreshTimer = undefined;
  }
  unsubscribeReminder?.();
  unsubscribeQuests?.();
  unsubscribeOpenTask?.();
  unsubscribeOpenNote?.();
  unsubscribeOpenFocus?.();
  unsubscribeFocusCommand?.();
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (updateTimer) {
    clearTimeout(updateTimer);
    updateTimer = undefined;
  }
});
</script>

<template>
  <div
    class="app-shell ld-page"
    :class="[
      themeClass,
      { 'is-focus': immersive, 'has-custom-bg': backgroundStyle !== null },
    ]"
  >
    <div
      v-if="backgroundStyle"
      class="app-custom-bg"
      :style="backgroundStyle"
      aria-hidden="true"
    />
    <div
      v-if="backgroundStyle"
      class="app-bg-veil"
      :style="{ opacity: backgroundStyle.opacity }"
      aria-hidden="true"
    />
    <AppTitleBar />
    <div class="app-body">
      <AppSidebar />
      <main class="app-main">
        <RouterView v-slot="{ Component }">
          <KeepAlive include="NotePage">
            <component :is="Component" />
          </KeepAlive>
        </RouterView>
      </main>
    </div>

    <ConfirmDialog />

    <LevelUpDialog
      v-if="showXp"
      :visible="questLevelUp !== null"
      :from="questLevelUp?.from ?? 0"
      :to="questLevelUp?.to ?? 0"
      :source="questLevelUp?.source"
      :theme="theme.theme"
      :action-text="labels.continueAction"
      @close="quest.dismissLevelUp()"
    />
    <LevelUpDialog
      v-if="showXp"
      :visible="reviewLevelUp !== null"
      :from="reviewLevelUp?.from ?? 0"
      :to="reviewLevelUp?.to ?? 0"
      :source="reviewLevelUp?.source"
      :theme="theme.theme"
      :action-text="t('common.continue')"
      @close="review.dismissLevelUp()"
    />
  </div>
</template>

<style scoped>
.app-shell {
  position: relative;
  isolation: isolate;
  flex-direction: column;
}

/* 自定义背景铺在壳层底色之上、页面内容之下；侧栏和标题栏仍然保持不透明。
   图片先降饱和、降对比，退成底纹，避免亮部和浅色卡片撞在同一个亮度区间。 */
.app-custom-bg {
  position: absolute;
  inset: 0;
  z-index: -1;
  background-position: center;
  background-size: cover;
  filter: saturate(0.82) contrast(0.94);
  pointer-events: none;
}

/* 背景之上再压一层主题色暗调（--ld-veil），把整张壁纸拉低半个明度档；
   和图片共用 opacity，用户调低背景强度时蒙层跟着变淡。 */
.app-bg-veil {
  position: absolute;
  inset: 0;
  z-index: -1;
  background-color: var(--ld-veil);
  pointer-events: none;
}

.app-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

/* 专注页是沉浸模式：收起主导航，场景铺满标题栏以下的宽度。 */
.app-shell.is-focus :deep(.app-sidebar) {
  display: none;
}
</style>
