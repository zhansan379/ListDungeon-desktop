<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue';
import { storeToRefs } from 'pinia';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PromptDialog from '@/components/PromptDialog.vue';
import LdToast from '@/components/LdToast.vue';
import { useThemeStore, THEME_OPTIONS } from '@/stores/theme';
import {
  usePersonalizationStore,
  type FocusMusicKind,
} from '@/stores/personalization';
import { useSettingsStore } from '@/stores/settings';
import { useCoachStore } from '@/stores/coach';
import { useQuestViewPrefsStore } from '@/stores/questViewPrefs';
import { useFeatureFlags } from '@/platform/features';
import {
  acknowledgeAiCoachNotice,
  aiCoachConfigured,
  aiCoachNoticeAcknowledged,
  aiCoachPrefs,
  DEFAULT_PRICING,
  saveAiCoachPrefs,
} from '@/platform/aiCoachPrefs';
import { aiChat } from '@/platform/aiClient';
import {
  clearUsageHistory,
  summaryCost,
  usageRevision,
  usageSummary,
} from '@/platform/aiUsage';
import { previewMusic, stopPreviewMusic } from '@/platform/focusAudio';
import { copyText } from '@/platform/clipboard';
import {
  deleteAsrModel,
  deleteAsrStream,
  downloadAsrModel,
  downloadAsrStream,
  cancelAsrModelDownload,
  cancelAsrStreamDownload,
  getAsrModelStatus,
  getAsrStreamStatus,
  resetAsrStream,
} from '@/platform/asr';
import { listen } from '@tauri-apps/api/event';
import { useMottoStore, type MottoItem } from '@/stores/motto';
import { clearAnswerAttempts } from '@/data/services/answerAttemptService';
import {
  DEFAULT_AI_API_PORT,
  buildAiPrompt,
  getAiApiStatus,
  readAiApiConfig,
  regenerateAiApiToken,
  saveAiApiConfig,
  syncAiApiServer,
  type AiApiRuntimeStatus,
} from '@/platform/aiApi';
import { useQuestStore } from '@/stores/quest';
import { getReviewBudget } from '@/data/services/reviewQueue';
import { localDate } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import {
  exportBundle,
  importBundle,
  parseBundle,
  serializeBundle,
} from '@/data/transfer/exportImport';
import { resetUserData } from '@/data/services/resetService';
import { makeCommandContext } from '@/platform/appContext';
import { getDatabase, getDatabaseBytes } from '@/platform/db';
import {
  createTaskTag,
  deleteTaskTag,
  listTaskTags,
  renameTaskTag,
  setTaskTagColor,
  type TaskTagView,
} from '@/data/services/tagService';
import {
  MAX_TASK_TAG_LENGTH,
  TASK_TAG_COLORS,
  type TaskTagColor,
  normalizeTaskTagName,
} from '@/domain/taskMeta';
import { reloadTaskTags } from '@/composables/useTaskTags';
import { notifyQuestsChanged } from '@/platform/questSync';
import { isReminderSoundEnabled, setReminderSound } from '@/platform/reminder';
import {
  exportBackupFile,
  makeBackupFilename,
  markBackupExported,
  pickBackupFile,
  readLastBackupAt,
} from '@/platform/backup';
import { applyBackupPrefs, collectBackupPrefs } from '@/platform/backupPrefs';
import {
  loadWebDavSyncState,
  readWebDavConfig,
  rebuildWebDavSnapshot,
  runWebDavSync,
  saveWebDavConfig,
  testWebDavConnection,
} from '@/platform/syncClient';
import type { WebDavConfig } from '@/data/transfer/webdavSync';
import { syncErrorCodeText, syncErrorText } from '@/platform/syncMessages';
import { confirmModal } from '@/platform/confirm';
import { APP_VERSION } from '@/platform/appContext';
import {
  getAutostartEnabled,
  isDesktopSystemSupported,
  readSystemInfo,
  resetGlobalShortcuts,
  setAutostartEnabled,
  setGlobalShortcut,
  setShortcutRecording,
  SHORTCUT_MAIN,
  SHORTCUT_WIDGET,
  SHORTCUT_TASK_SWITCHER,
  SHORTCUT_NOTE_SWITCHER,
  SHORTCUT_FOCUS_TOGGLE,
  SHORTCUT_FOCUS_FINISH,
  type ShortcutAction,
  type ShortcutStatus,
} from '@/platform/system';
import {
  checkForUpdate,
  getUpdateEndpoint,
  installUpdate,
  setUpdateEndpoint,
  updateEndpointLabel,
  updateErrorText,
  updateSupported,
  type UpdateInfo,
} from '@/platform/update';
import {
  formatBytes,
  formatCount,
  formatCountCompact,
  formatCny,
  formatDateTime,
  formatTrafficBytes,
} from '@/ui/display';
import { messageOf } from '@/utils/error';
import { useToast } from '@/composables/useToast';
import { LOCALE_OPTIONS, setLocale, useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const { t, locale } = useI18n();
const { isAdventure, setAdventure } = useUiMode();
const theme = useThemeStore();
const personalization = usePersonalizationStore();
const settingsStore = useSettingsStore();
const coachStore = useCoachStore();
const questView = useQuestViewPrefsStore();
const { notesEnabled, setNotesEnabled, aiCoachEnabled, setAiCoachEnabled } =
  useFeatureFlags();
const mottoStore = useMottoStore();
const questStore = useQuestStore();
const { items: mottoItems, customized: mottoCustomized } =
  storeToRefs(mottoStore);
const { toast, showToast } = useToast();

const {
  settings,
  error: settingsError,
  savedHint,
} = storeToRefs(settingsStore);
const { background, backgroundOpacity, workMusicName, breakMusicName } =
  storeToRefs(personalization);

const backgroundBusy = ref(false);
const backgroundError = ref('');
const musicBusy = ref<'' | FocusMusicKind>('');
const musicError = ref('');
const backgroundOpacityValue = computed({
  get: () => backgroundOpacity.value,
  set: (value: number) => personalization.setBackgroundOpacity(value),
});

const busy = ref<'' | 'export' | 'import' | 'clear'>('');
const desktopSupported = isDesktopSystemSupported();
const autostartEnabled = ref(false);
const autostartBusy = ref(false);
const reminderSound = ref(isReminderSoundEnabled());
const systemVersion = ref(APP_VERSION);
const shortcuts = ref<ShortcutStatus[]>([]);
const shortcutRecording = ref<ShortcutAction | ''>('');
const shortcutBusy = ref(false);
const shortcutError = ref('');
const SHORTCUT_ROWS: {
  action: ShortcutAction;
  label: string;
  fallback: string;
}[] = [
  { action: 'main', label: 'settings.shortcutMain', fallback: SHORTCUT_MAIN },
  {
    action: 'widget',
    label: 'settings.shortcutWidget',
    fallback: SHORTCUT_WIDGET,
  },
  {
    action: 'task_switcher',
    label: 'settings.shortcutSwitcher',
    fallback: SHORTCUT_TASK_SWITCHER,
  },
  {
    action: 'note_switcher',
    label: 'settings.shortcutNoteSwitcher',
    fallback: SHORTCUT_NOTE_SWITCHER,
  },
  {
    action: 'focus_toggle',
    label: 'settings.shortcutFocusToggle',
    fallback: SHORTCUT_FOCUS_TOGGLE,
  },
  {
    action: 'focus_finish',
    label: 'settings.shortcutFocusFinish',
    fallback: SHORTCUT_FOCUS_FINISH,
  },
];
const shortcutRows = computed(() =>
  SHORTCUT_ROWS.map((row) => {
    const status = shortcuts.value.find((item) => item.action === row.action);
    return {
      action: row.action,
      label: t(row.label),
      keys: status?.keys ?? row.fallback,
      ok: status?.ok ?? true,
    };
  }),
);
const shortcutsCustomized = computed(() =>
  shortcutRows.value.some((row) => {
    const fallback = SHORTCUT_ROWS.find(
      (item) => item.action === row.action,
    )?.fallback;
    return fallback !== undefined && row.keys !== fallback;
  }),
);
const shortcutsFailed = computed(() =>
  desktopSupported ? shortcutRows.value.some((row) => !row.ok) : false,
);
const updateBusy = ref<'idle' | 'check' | 'install'>('idle');
const updateStatus = ref('');
const updateInfo = ref<UpdateInfo | null>(null);
const updateEndpointDialog = ref(false);
const updateEndpointInput = ref('');
const endpointLabel = ref(updateEndpointLabel());
const dataMessage = ref('');
const dataError = ref('');
const stats = reactive({ task: 0, card: 0, review: 0 });
const sizeText = ref('—');
const lastBackupAt = ref<number | null>(null);
const lastBackupText = computed(() =>
  lastBackupAt.value
    ? formatDateTime(lastBackupAt.value)
    : t('settings.neverBackedUp'),
);
const webdav = reactive<WebDavConfig>(readWebDavConfig());
const syncBusy = ref<'' | 'test' | 'sync' | 'snapshot'>('');
const syncMessage = ref('');
const syncError = ref('');
const syncLastAt = ref<number | null>(null);
const syncLastUp = ref(0);
const syncLastDown = ref(0);
const syncLastText = computed(() => {
  if (!syncLastAt.value) return t('settings.syncNever');
  return `${formatDateTime(syncLastAt.value)} · ${t(
    'settings.syncTrafficPlain',
    {
      up: formatTrafficBytes(syncLastUp.value),
      down: formatTrafficBytes(syncLastDown.value),
    },
  )}`;
});
const aiApi = reactive({
  enabled: false,
  port: DEFAULT_AI_API_PORT,
  token: '',
});
const aiApiStatus = ref<AiApiRuntimeStatus>({
  running: false,
  port: null,
  url: null,
  error: '',
});
const aiApiBusy = ref(false);
const aiCoachBusy = ref(false);

const usagePeriods = computed(() => {
  void usageRevision.value;
  return [
    {
      key: 'today',
      label: t('settings.aiUsageToday'),
      summary: usageSummary(1),
    },
    { key: 'week', label: t('settings.aiUsageWeek'), summary: usageSummary(7) },
    {
      key: 'month',
      label: t('settings.aiUsageMonth'),
      summary: usageSummary(30),
    },
  ].map((item) => ({ ...item, cost: summaryCost(item.summary) }));
});

const usageBreakdown = computed(() => {
  void usageRevision.value;
  const summary = usageSummary(30);
  return { summary, cost: summaryCost(summary) };
});

function usageTokens(summary: {
  inputTokens: number;
  outputTokens: number;
}): string {
  return formatCountCompact(summary.inputTokens + summary.outputTokens);
}

function usageMinutes(ms: number): string {
  return (ms / 60_000).toFixed(1);
}

function resetUsagePricing(): void {
  aiCoachPrefs.pricing = { ...DEFAULT_PRICING };
  saveAiCoachPrefs();
}

async function resetUsageStats(): Promise<void> {
  const ok = await confirmModal({
    title: t('settings.aiUsageResetTitle'),
    content: t('settings.aiUsageResetBody'),
    confirmText: t('settings.aiUsageResetConfirm'),
    danger: true,
  });
  if (!ok) return;
  clearUsageHistory();
  showToast(t('settings.aiUsageResetDone'));
}

const asrModel = reactive({
  installed: false,
  size: 0,
  busy: false,
  percent: 0,
});
const streamModel = reactive({
  installed: false,
  size: 0,
  busy: false,
  percent: 0,
});
let unlistenAsr: (() => void) | null = null;
let unlistenStream: (() => void) | null = null;

onMounted(async () => {
  void refreshAsrModel();
  void refreshStreamModel();
  try {
    unlistenAsr = await listen<{ downloaded: number; total: number }>(
      'asr-model-progress',
      (event) => {
        const { downloaded, total } = event.payload;
        if (total > 0) {
          asrModel.percent = Math.round((downloaded / total) * 100);
        }
      },
    );
    unlistenStream = await listen<{ downloaded: number; total: number }>(
      'asr-stream-progress',
      (event) => {
        const { downloaded, total } = event.payload;
        if (total > 0) {
          streamModel.percent = Math.round((downloaded / total) * 100);
        }
      },
    );
  } catch {
    // 浏览器预览没有 Tauri 事件
  }
});

onUnmounted(() => {
  unlistenAsr?.();
  unlistenAsr = null;
  unlistenStream?.();
  unlistenStream = null;
});

async function refreshAsrModel(): Promise<void> {
  try {
    const status = await getAsrModelStatus();
    asrModel.installed = status.installed;
    asrModel.size = status.size;
  } catch {
    asrModel.installed = false;
  }
}

async function refreshStreamModel(): Promise<void> {
  try {
    const status = await getAsrStreamStatus();
    streamModel.installed = status.installed;
    streamModel.size = status.size;
  } catch {
    streamModel.installed = false;
  }
}

function onAsrProviderChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  const next =
    value === 'local'
      ? 'local'
      : value === 'local-stream'
        ? 'local-stream'
        : 'cloud';
  if (next !== 'local-stream' && aiCoachPrefs.asrProvider === 'local-stream') {
    void resetAsrStream();
  }
  aiCoachPrefs.asrProvider = next;
  saveAiCoachPrefs();
}

async function startAsrDownload(): Promise<void> {
  if (asrModel.busy) return;
  asrModel.busy = true;
  asrModel.percent = 0;
  try {
    const status = await downloadAsrModel();
    asrModel.installed = status.installed;
    asrModel.size = status.size;
    showToast(t('settings.asrDownloaded'));
  } catch (error) {
    if (messageOf(error).includes('ASR_DOWNLOAD_CANCELLED')) {
      showToast(t('settings.asrCancelled'));
      return;
    }
    showToast(t('settings.asrDownloadFailed', { error: messageOf(error) }));
  } finally {
    asrModel.busy = false;
  }
}

async function cancelAsrDownload(): Promise<void> {
  await cancelAsrModelDownload();
}

async function removeAsrModel(): Promise<void> {
  const ok = await confirmModal({
    title: t('settings.asrDeleteTitle'),
    content: t('settings.asrDeleteBody'),
    confirmText: t('settings.asrDeleteConfirm'),
    danger: true,
  });
  if (!ok) return;
  try {
    await deleteAsrModel();
    await refreshAsrModel();
    showToast(t('settings.asrDeleted'));
  } catch (error) {
    showToast(t('settings.asrDownloadFailed', { error: messageOf(error) }));
  }
}

async function startStreamDownload(): Promise<void> {
  if (streamModel.busy) return;
  streamModel.busy = true;
  streamModel.percent = 0;
  try {
    const status = await downloadAsrStream();
    streamModel.installed = status.installed;
    streamModel.size = status.size;
    showToast(t('settings.asrStreamDownloaded'));
  } catch (error) {
    if (messageOf(error).includes('ASR_DOWNLOAD_CANCELLED')) {
      showToast(t('settings.asrCancelled'));
      return;
    }
    showToast(t('settings.asrDownloadFailed', { error: messageOf(error) }));
  } finally {
    streamModel.busy = false;
  }
}

async function cancelStreamDownload(): Promise<void> {
  await cancelAsrStreamDownload();
}

async function removeStreamModel(): Promise<void> {
  const ok = await confirmModal({
    title: t('settings.asrStreamDeleteTitle'),
    content: t('settings.asrStreamDeleteBody'),
    confirmText: t('settings.asrDeleteConfirm'),
    danger: true,
  });
  if (!ok) return;
  try {
    await deleteAsrStream();
    await resetAsrStream();
    await refreshStreamModel();
    showToast(t('settings.asrStreamDeleted'));
  } catch (error) {
    showToast(t('settings.asrDownloadFailed', { error: messageOf(error) }));
  }
}

/** 第一次开启时说明数据会发给配置的服务商；取消则不打开开关。 */
async function toggleAiCoach(): Promise<void> {
  if (!aiCoachEnabled.value && !aiCoachNoticeAcknowledged()) {
    const ok = await confirmModal({
      title: t('settings.aiCoachEnableTitle'),
      content: t('settings.aiCoachEnableBody'),
      confirmText: t('settings.aiCoachEnableConfirm'),
    });
    if (!ok) return;
    acknowledgeAiCoachNotice();
  }
  setAiCoachEnabled(!aiCoachEnabled.value);
}

async function testAiCoach(): Promise<void> {
  if (aiCoachBusy.value || !aiCoachConfigured.value) return;
  saveAiCoachPrefs();
  aiCoachBusy.value = true;
  try {
    const result = await aiChat({
      endpoint: aiCoachPrefs.endpoint,
      model: aiCoachPrefs.model,
      apiKey: aiCoachPrefs.apiKey,
      messages: [
        { role: 'system', content: 'Reply with json only: {"ok":true}' },
        { role: 'user', content: 'ping' },
      ],
      maxTokens: 32,
      temperature: 0,
    });
    const raw = result.content;
    const ok = /"ok"\s*:\s*true/i.test(raw);
    showToast(
      ok
        ? t('settings.aiCoachTestOk')
        : t('settings.aiCoachTestFailed', { error: raw.slice(0, 80) }),
    );
  } catch (error) {
    showToast(t('settings.aiCoachTestFailed', { error: messageOf(error) }));
  } finally {
    aiCoachBusy.value = false;
  }
}

async function clearAiCoachRecords(): Promise<void> {
  const ok = await confirmModal({
    title: t('settings.aiCoachClearTitle'),
    content: t('settings.aiCoachClearBody'),
    confirmText: t('settings.aiCoachClearConfirm'),
    danger: true,
  });
  if (!ok) return;
  coachStore.clearAll();
  try {
    await clearAnswerAttempts(await getDatabase());
  } catch {
    // 历史表清不掉也不阻塞草稿清理
  }
  showToast(t('settings.aiCoachCleared'));
}
const plan = reactive({
  newLearned: 0,
  reviewed: 0,
  newPoolCount: 0,
  ready: false,
});
const limitDialog = ref<'' | 'new' | 'review'>('');

const taskTags = ref<TaskTagView[]>([]);
const tagBusy = ref(false);
const tagError = ref('');
const newTagName = ref('');
const tagEditName = ref('');
const tagEditDraft = ref('');

function tagColorLabel(color: TaskTagColor): string {
  const key = `color${color.charAt(0).toUpperCase()}${color.slice(1)}`;
  return t(`settings.${key}`);
}

const TAG_PREVIEW = 8;
const MOTTO_PREVIEW = 8;
const tagsExpanded = ref(false);
const mottosExpanded = ref(false);
const visibleTags = computed(() =>
  tagsExpanded.value ? taskTags.value : taskTags.value.slice(0, TAG_PREVIEW),
);
const visibleMottos = computed(() =>
  mottosExpanded.value
    ? mottoItems.value
    : mottoItems.value.slice(0, MOTTO_PREVIEW),
);

const MAX_MOTTO_LENGTH = 60;
const mottoDialogVisible = ref(false);
const mottoEditId = ref('');
const mottoDraft = ref('');
const mottoError = ref('');

function openMottoCreate(): void {
  mottoEditId.value = '';
  mottoDraft.value = '';
  mottoError.value = '';
  mottoDialogVisible.value = true;
}

function openMottoEdit(item: MottoItem): void {
  mottoEditId.value = item.id;
  mottoDraft.value = item.text;
  mottoError.value = '';
  mottoDialogVisible.value = true;
}

function saveMotto(value: string): void {
  const saved = mottoEditId.value
    ? mottoStore.update(mottoEditId.value, value)
    : mottoStore.add(value);
  if (!saved) {
    mottoError.value = t('settings.mottoDuplicate');
    return;
  }
  mottoError.value = '';
  mottoDialogVisible.value = false;
  mottosExpanded.value = true;
  showToast(
    mottoEditId.value ? t('settings.mottoSaved') : t('settings.mottoAdded'),
  );
}

async function removeMotto(item: MottoItem): Promise<void> {
  if (mottoItems.value.length <= 1) {
    mottoError.value = t('settings.mottoKeepOne');
    return;
  }
  const ok = await confirmModal({
    title: t('settings.mottoDeleteTitle'),
    content: t('settings.mottoDeleteContent', { text: item.text }),
    confirmText: t('common.delete'),
  });
  if (!ok) return;
  if (!mottoStore.remove(item.id)) {
    mottoError.value = t('settings.mottoKeepOne');
    return;
  }
  mottoError.value = '';
}

async function resetMottos(): Promise<void> {
  const ok = await confirmModal({
    title: t('settings.mottoRestoreTitle'),
    content: t('settings.mottoRestoreContent'),
    confirmText: t('settings.mottoRestoreConfirm'),
  });
  if (!ok) return;
  mottoStore.reset();
  mottoError.value = '';
  showToast(t('settings.mottoRestored'));
}

async function refreshTags(): Promise<void> {
  try {
    const database = await getDatabase();
    taskTags.value = await listTaskTags(database);
    tagError.value = '';
  } catch (errorValue) {
    tagError.value = messageOf(errorValue);
  }
}

async function createTag(): Promise<void> {
  const name = normalizeTaskTagName(newTagName.value);
  if (!name || tagBusy.value) return;
  if (taskTags.value.some((tag) => tag.name === name)) {
    tagError.value = t('settings.tagExists');
    return;
  }
  tagBusy.value = true;
  tagError.value = '';
  try {
    const database = await getDatabase();
    await createTaskTag(database, name);
    newTagName.value = '';
    tagsExpanded.value = true;
    await refreshTags();
    void reloadTaskTags();
  } catch (errorValue) {
    tagError.value = messageOf(errorValue);
  } finally {
    tagBusy.value = false;
  }
}

function startTagEdit(name: string): void {
  tagEditName.value = name;
  tagEditDraft.value = name;
  void nextTick(() => {
    const input = document.querySelector<HTMLInputElement>('.tag-edit-input');
    input?.focus();
    input?.select();
  });
}

function cancelTagEdit(): void {
  tagEditName.value = '';
  tagEditDraft.value = '';
}

async function commitTagRename(): Promise<void> {
  const from = tagEditName.value;
  if (!from || tagBusy.value) return;
  const to = normalizeTaskTagName(tagEditDraft.value);
  tagEditName.value = '';
  if (!to || to === from) return;

  tagBusy.value = true;
  tagError.value = '';
  try {
    const database = await getDatabase();
    await renameTaskTag(database, from, to);
    await refreshTags();
    void reloadTaskTags();
    void notifyQuestsChanged('settings').catch(() => {});
  } catch (errorValue) {
    tagError.value = messageOf(errorValue);
  } finally {
    tagBusy.value = false;
  }
}

async function pickTagColor(name: string, color: TaskTagColor): Promise<void> {
  if (tagBusy.value) return;
  tagBusy.value = true;
  tagError.value = '';
  try {
    const database = await getDatabase();
    await setTaskTagColor(database, name, color);
    await refreshTags();
    void reloadTaskTags();
  } catch (errorValue) {
    tagError.value = messageOf(errorValue);
  } finally {
    tagBusy.value = false;
  }
}

async function removeTag(name: string): Promise<void> {
  if (tagBusy.value) return;
  const target = taskTags.value.find((tag) => tag.name === name);
  const ok = await confirmModal({
    title: t('settings.tagDeleteTitle'),
    content: target?.count
      ? t('settings.tagDeleteUsed', { name, count: target.count })
      : t('settings.tagDeleteUnused', { name }),
    confirmText: t('common.delete'),
  });
  if (!ok) return;

  tagBusy.value = true;
  tagError.value = '';
  try {
    const database = await getDatabase();
    await deleteTaskTag(database, name);
    await refreshTags();
    void reloadTaskTags();
    void notifyQuestsChanged('settings').catch(() => {});
  } catch (errorValue) {
    tagError.value = messageOf(errorValue);
  } finally {
    tagBusy.value = false;
  }
}

const retentionOptions = [
  { value: 0.85, labelKey: 'settings.retentionRelaxed' },
  { value: 0.9, labelKey: 'settings.retentionBalanced' },
  { value: 0.95, labelKey: 'settings.retentionSolid' },
];

const newPresets = [
  { value: 5, labelKey: 'settings.presetRelaxed' },
  { value: 10, labelKey: 'settings.presetStandard' },
  { value: 20, labelKey: 'settings.presetSprint' },
];

const limitDialogValue = computed(() =>
  limitDialog.value === 'review'
    ? settings.value.reviewDailyLimit
    : settings.value.dailyNewLimit,
);

const planUsage = computed(() => {
  const parts = [
    t('settings.planTodayNew', {
      learned: plan.newLearned,
      limit: settings.value.dailyNewLimit,
    }),
    t('settings.planReview', {
      reviewed: plan.reviewed,
      limit: settings.value.reviewDailyLimit,
    }),
  ];
  if (plan.newPoolCount > 0) {
    parts.push(t('settings.planQueue', { count: plan.newPoolCount }));
  }
  return parts.join(' · ');
});

async function refreshPlan(): Promise<void> {
  try {
    const db = await getDatabase();
    const now = Date.now();
    const budget = await getReviewBudget(db, {
      now,
      today: localDate(now, getTimeZone()),
    });
    plan.newLearned = budget.newLearned;
    plan.reviewed = budget.reviewed;
    plan.newPoolCount = budget.newPoolCount;
    plan.ready = true;
  } catch {
    plan.ready = false;
  }
}

async function refreshData(): Promise<void> {
  try {
    const db = await getDatabase();
    const info = await db.read(async (tx) => ({
      task: await tx.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM task WHERE deleted_at IS NULL',
      ),
      card: await tx.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM card WHERE deleted_at IS NULL',
      ),
      review: await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM review'),
    }));
    stats.task = Number(info.task?.n ?? 0);
    stats.card = Number(info.card?.n ?? 0);
    stats.review = Number(info.review?.n ?? 0);
    sizeText.value = formatBytes(await getDatabaseBytes());
    dataError.value = '';
  } catch (error) {
    dataError.value = messageOf(error);
  }
}

function refreshBackupTime(): void {
  lastBackupAt.value = readLastBackupAt();
}

function persistWebDav(): void {
  saveWebDavConfig(webdav);
}

async function refreshSyncState(): Promise<void> {
  try {
    const state = await loadWebDavSyncState();
    syncLastAt.value = state.lastSyncAt;
    syncLastUp.value = state.lastUploadedBytes;
    syncLastDown.value = state.lastDownloadedBytes;
    if (state.lastError) {
      syncError.value = syncErrorCodeText(state.lastError);
    }
  } catch {
    // 同步状态读不到时保持空态
  }
}

async function testSync(): Promise<void> {
  if (busy.value || syncBusy.value) return;
  persistWebDav();
  syncBusy.value = 'test';
  syncMessage.value = t('settings.syncTesting');
  syncError.value = '';
  try {
    const result = await testWebDavConnection({ ...webdav });
    syncMessage.value = result.fileExists
      ? t('settings.syncTestOkFile')
      : t('settings.syncTestOk');
  } catch (error) {
    syncMessage.value = '';
    syncError.value = syncErrorText(error);
  } finally {
    syncBusy.value = '';
  }
}

async function syncNow(): Promise<void> {
  if (busy.value || syncBusy.value) return;
  persistWebDav();
  syncBusy.value = 'sync';
  syncMessage.value = t('settings.syncing');
  syncError.value = '';
  try {
    const result = await runWebDavSync();
    let message: string;
    if (result.pushed) {
      message = result.pulled
        ? t('settings.syncDoneBoth')
        : t('settings.syncDonePush');
    } else if (result.pulled) {
      message = t('settings.syncDonePull');
    } else {
      message = t('settings.syncDoneNoop');
    }
    if (result.unsupportedRefs > 0) {
      message += t('settings.syncUnsupported', {
        count: result.unsupportedRefs,
      });
    }
    syncMessage.value = `${message}${t('settings.syncTraffic', {
      up: formatTrafficBytes(result.uploadedBytes),
      down: formatTrafficBytes(result.downloadedBytes),
    })}`;
    syncLastAt.value = Date.now();
    syncLastUp.value = result.uploadedBytes;
    syncLastDown.value = result.downloadedBytes;
    await Promise.all([
      refreshData(),
      refreshTags(),
      questStore.refresh().catch(() => {}),
    ]);
    void notifyQuestsChanged('settings').catch(() => {});
  } catch (error) {
    syncMessage.value = '';
    syncError.value = syncErrorText(error);
    await refreshSyncState();
  } finally {
    syncBusy.value = '';
  }
}

async function rebuildSnapshotNow(): Promise<void> {
  if (busy.value || syncBusy.value) return;
  persistWebDav();
  const ok = await confirmModal({
    title: t('settings.syncSnapshotConfirmTitle'),
    content: t('settings.syncSnapshotConfirmContent'),
    confirmText: t('settings.syncSnapshotConfirmAction'),
  });
  if (!ok) return;
  syncBusy.value = 'snapshot';
  syncMessage.value = t('settings.syncSnapshotUploading');
  syncError.value = '';
  try {
    const result = await rebuildWebDavSnapshot();
    syncMessage.value = t('settings.syncSnapshotDone', {
      size: formatTrafficBytes(result.uploadedBytes),
    });
    syncLastAt.value = result.snapshotAt;
    syncLastUp.value = result.uploadedBytes;
    syncLastDown.value = 0;
  } catch (error) {
    syncMessage.value = '';
    syncError.value = syncErrorText(error);
  } finally {
    syncBusy.value = '';
  }
}

function saveLimit(value: number): void {
  if (limitDialog.value === 'review')
    void settingsStore.setReviewDailyLimit(value);
  else void settingsStore.setDailyNewLimit(value);
  limitDialog.value = '';
}

async function exportBackup(): Promise<void> {
  if (busy.value) return;
  busy.value = 'export';
  dataMessage.value = t('settings.generating');
  try {
    const db = await getDatabase();
    const bundle = await exportBundle(db, makeCommandContext(), {
      includeSettings: true,
    });
    bundle.prefs = collectBackupPrefs();
    const json = serializeBundle(bundle);
    const location = await exportBackupFile(makeBackupFilename(), json);
    if (!location) {
      dataMessage.value = t('settings.exportCanceled');
      return;
    }
    markBackupExported();
    refreshBackupTime();
    dataMessage.value = t('settings.exportDone', {
      tasks: bundle.data.task.filter((task) => task.deleted_at === null).length,
      cards: bundle.data.card.filter((card) => card.deleted_at === null).length,
      events: bundle.data.actionEvent.length,
      size: formatBytes(json.length),
    });
  } catch (error) {
    dataMessage.value = t('settings.exportFailed', {
      error: messageOf(error),
    });
  } finally {
    busy.value = '';
  }
}

function importErrorText(error: unknown): string {
  if (error instanceof SyntaxError) return t('settings.errNotJson');
  const message = messageOf(error);
  if (message === 'IMPORT_FORMAT_INVALID') return t('settings.errNotBackup');
  if (message === 'IMPORT_DATA_MISSING') return t('settings.errMissingData');
  if (message.startsWith('IMPORT_DATA_INVALID'))
    return t('settings.errInvalidData');
  if (message.startsWith('IMPORT_SCHEMA_UNSUPPORTED')) {
    return t('settings.errNewerVersion');
  }
  return message;
}

async function importBackup(): Promise<void> {
  if (busy.value) return;
  busy.value = 'import';
  dataMessage.value = t('settings.chooseBackup');
  try {
    const picked = await pickBackupFile();
    if (!picked) {
      dataMessage.value = t('settings.importCanceled');
      return;
    }
    const bundle = parseBundle(picked.text);
    const ok = await confirmModal({
      title: t('settings.importConfirmTitle'),
      content: t('settings.importConfirmContent', {
        tasks: bundle.data.task.length,
        cards: bundle.data.card.length,
      }),
      confirmText: t('settings.importConfirmAction'),
    });
    if (!ok) {
      dataMessage.value = t('settings.importCanceled');
      return;
    }
    const db = await getDatabase();
    const summary = await importBundle(db, bundle, 'merge', {
      applySettings: true,
    });
    const prefsChanged = applyBackupPrefs(bundle.prefs);
    dataMessage.value = t('settings.importDone', {
      events: summary.eventsAdded,
      reviews: summary.reviewsAdded,
      entities: summary.entitiesUpdated,
    });
    await Promise.all([
      refreshData(),
      refreshPlan(),
      settingsStore.load(),
      questStore.refresh().catch(() => {}),
    ]);
    void notifyQuestsChanged('settings').catch(() => {});

    // 文件导入不会写 outbox；在已配置云同步的设备上补推一份快照，
    // 否则其它设备通过增量同步永远看不到这次恢复的数据。
    const syncConfig = readWebDavConfig();
    if (syncConfig.username && syncConfig.password) {
      syncBusy.value = 'snapshot';
      try {
        const result = await rebuildWebDavSnapshot();
        syncMessage.value = t('settings.importSnapshotDone', {
          size: formatTrafficBytes(result.uploadedBytes),
        });
        syncLastAt.value = result.snapshotAt;
        syncLastUp.value = result.uploadedBytes;
        syncLastDown.value = 0;
      } catch (errorValue) {
        syncError.value = syncErrorText(errorValue);
      } finally {
        syncBusy.value = '';
      }
    }

    // 主题/语言等偏好写的是 localStorage，运行中的 store 不会自动重读；
    // 给用户看一眼导入结果后刷新界面，让新偏好和导入数据一起生效。
    if (prefsChanged) {
      dataMessage.value = t('settings.importReloading');
      window.setTimeout(() => window.location.reload(), 1200);
    }
  } catch (error) {
    dataMessage.value = t('settings.importFailed', {
      error: importErrorText(error),
    });
  } finally {
    busy.value = '';
  }
}

async function clearAllData(): Promise<void> {
  if (busy.value) return;
  const ok = await confirmModal({
    title: t('settings.clearDataTitle'),
    content: t('settings.clearDataContent'),
    confirmText: t('settings.clearDataConfirm'),
    danger: true,
  });
  if (!ok) return;

  busy.value = 'clear';
  dataMessage.value = t('settings.clearingDataMessage');
  try {
    const db = await getDatabase();
    await resetUserData(db);
    coachStore.clearAll();
    dataMessage.value = t('settings.clearedReloading');
    window.location.reload();
  } catch (errorValue) {
    dataMessage.value = t('settings.clearDataFailed', {
      error: messageOf(errorValue),
    });
    busy.value = '';
  }
}

async function refreshSystem(): Promise<void> {
  const [info, autostart] = await Promise.all([
    readSystemInfo(),
    getAutostartEnabled(),
  ]);
  systemVersion.value = info.version || APP_VERSION;
  shortcuts.value = info.shortcuts;
  autostartEnabled.value = autostart;
}

async function toggleAutostart(): Promise<void> {
  if (!desktopSupported || autostartBusy.value) return;
  autostartBusy.value = true;
  const next = !autostartEnabled.value;
  const ok = await setAutostartEnabled(next);
  if (ok) autostartEnabled.value = next;
  else updateStatus.value = t('settings.autostartFailed');
  autostartBusy.value = false;
}

function toggleReminderSound(): void {
  reminderSound.value = !reminderSound.value;
  void setReminderSound(reminderSound.value);
}

const RECORD_MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'ShiftLeft',
  'ShiftRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'CapsLock',
  'NumLock',
]);

/** KeyboardEvent.code 转成快捷键解析器认识、同时适合展示的写法。 */
const SHORTCUT_KEY_ALIASES: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};

function shortcutKeyToken(code: string): string {
  if (SHORTCUT_KEY_ALIASES[code]) return SHORTCUT_KEY_ALIASES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

function shortcutComboFromEvent(event: KeyboardEvent): string | null {
  if (!event.code || RECORD_MODIFIER_CODES.has(event.code)) return null;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Super');
  // 至少要有 Ctrl / Alt / Win 之一，纯字母或纯 Shift 会抢走正常输入。
  if (!parts.some((part) => part !== 'Shift')) return null;
  parts.push(shortcutKeyToken(event.code));
  return parts.join('+');
}

function shortcutMessage(errorValue: unknown): string {
  const raw = messageOf(errorValue);
  const code = raw.split(':')[0]?.trim() ?? '';
  switch (code) {
    case 'SHORTCUT_TAKEN':
      return t('settings.shortcutTaken');
    case 'SHORTCUT_DUPLICATE':
      return t('settings.shortcutDuplicate');
    case 'SHORTCUT_NEEDS_MODIFIER':
      return t('settings.shortcutNeedsModifier');
    case 'SHORTCUT_INVALID':
      return t('settings.shortcutInvalid');
    default:
      return raw;
  }
}

function startShortcutRecord(action: ShortcutAction): void {
  if (!desktopSupported || shortcutBusy.value || shortcutRecording.value)
    return;
  shortcutError.value = '';
  shortcutRecording.value = action;
  window.addEventListener('keydown', onShortcutKeydown, true);
  void setShortcutRecording(true);
}

function stopShortcutRecord(): void {
  window.removeEventListener('keydown', onShortcutKeydown, true);
  if (shortcutRecording.value) void setShortcutRecording(false);
  shortcutRecording.value = '';
}

async function onShortcutKeydown(event: KeyboardEvent): Promise<void> {
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') {
    stopShortcutRecord();
    return;
  }
  const action = shortcutRecording.value;
  if (!action) return;
  const keys = shortcutComboFromEvent(event);
  if (!keys) return; // 只按了修饰键，等主键
  shortcutBusy.value = true;
  try {
    shortcuts.value = await setGlobalShortcut(action, keys);
    shortcutError.value = '';
  } catch (errorValue) {
    shortcutError.value = shortcutMessage(errorValue);
  } finally {
    shortcutBusy.value = false;
    stopShortcutRecord();
  }
}

async function resetShortcutKeys(): Promise<void> {
  if (!desktopSupported || shortcutBusy.value) return;
  shortcutBusy.value = true;
  shortcutError.value = '';
  try {
    shortcuts.value = await resetGlobalShortcuts();
  } catch (errorValue) {
    shortcutError.value = shortcutMessage(errorValue);
  } finally {
    shortcutBusy.value = false;
  }
}

async function chooseBackground(): Promise<void> {
  if (backgroundBusy.value) return;
  backgroundBusy.value = true;
  backgroundError.value = '';
  try {
    if (await personalization.chooseBackground()) {
      showToast(t('settings.backgroundSaved'));
    }
  } catch (errorValue) {
    backgroundError.value = messageOf(errorValue);
  } finally {
    backgroundBusy.value = false;
  }
}

async function clearBackground(): Promise<void> {
  if (backgroundBusy.value) return;
  backgroundBusy.value = true;
  backgroundError.value = '';
  try {
    await personalization.clearBackground();
    showToast(t('settings.backgroundCleared'));
  } catch (errorValue) {
    backgroundError.value = messageOf(errorValue);
  } finally {
    backgroundBusy.value = false;
  }
}

async function chooseMusic(kind: FocusMusicKind): Promise<void> {
  if (musicBusy.value) return;
  musicBusy.value = kind;
  musicError.value = '';
  stopPreviewMusic();
  try {
    if (await personalization.chooseFocusMusic(kind)) {
      showToast(t('settings.musicSaved'));
    }
  } catch (errorValue) {
    musicError.value = messageOf(errorValue);
  } finally {
    musicBusy.value = '';
  }
}

async function clearMusic(kind: FocusMusicKind): Promise<void> {
  if (musicBusy.value) return;
  musicBusy.value = kind;
  musicError.value = '';
  stopPreviewMusic();
  try {
    await personalization.clearFocusMusic(kind);
    showToast(t('settings.musicCleared'));
  } catch (errorValue) {
    musicError.value = messageOf(errorValue);
  } finally {
    musicBusy.value = '';
  }
}

async function previewFocusMusic(kind: FocusMusicKind): Promise<void> {
  musicError.value = '';
  try {
    await previewMusic(kind);
  } catch (errorValue) {
    musicError.value = messageOf(errorValue);
  }
}

function openUpdateEndpoint(): void {
  if (!updateSupported()) {
    updateStatus.value = t('settings.updateDesktopOnly');
    return;
  }
  updateEndpointInput.value = getUpdateEndpoint();
  updateEndpointDialog.value = true;
}

function saveUpdateEndpoint(value: string): void {
  setUpdateEndpoint(value);
  endpointLabel.value = updateEndpointLabel();
  updateEndpointDialog.value = false;
  updateStatus.value = value.trim()
    ? t('settings.updateSourceSaved')
    : t('settings.updateSourceCleared');
  updateInfo.value = null;
}

async function checkUpdate(): Promise<void> {
  if (updateBusy.value !== 'idle') return;
  if (!updateSupported()) {
    updateStatus.value = t('settings.updateDesktopOnly');
    return;
  }
  if (!getUpdateEndpoint()) {
    openUpdateEndpoint();
    updateStatus.value = t('settings.updateSetSourceFirst');
    return;
  }
  updateBusy.value = 'check';
  updateStatus.value = t('settings.checkingUpdates');
  updateInfo.value = null;
  try {
    const info = await checkForUpdate();
    updateInfo.value = info;
    updateStatus.value = info
      ? t('settings.updateAvailable', { version: info.version })
      : t('settings.updateLatest');
  } catch (error) {
    updateStatus.value = updateErrorText(error);
  } finally {
    updateBusy.value = 'idle';
  }
}

async function installAvailableUpdate(): Promise<void> {
  const info = updateInfo.value;
  if (!info || updateBusy.value !== 'idle') return;
  const ok = await confirmModal({
    title: t('settings.updateInstallTitle'),
    content: t('settings.updateInstallContent', { version: info.version }),
    confirmText: t('platform.downloadInstall'),
  });
  if (!ok) return;
  updateBusy.value = 'install';
  updateStatus.value = t('settings.downloadingUpdate');
  try {
    await installUpdate();
  } catch (error) {
    updateStatus.value = updateErrorText(error);
    updateBusy.value = 'idle';
  }
}

function onExternalSync(): void {
  void refreshSyncState();
  void refreshData();
  void refreshPlan();
  void refreshTags();
}

async function refreshAiApi(): Promise<void> {
  try {
    const config = await readAiApiConfig();
    aiApi.enabled = config.enabled;
    aiApi.port = config.port;
    aiApi.token = config.token;
    aiApiStatus.value = await getAiApiStatus();
  } catch (error) {
    aiApiStatus.value = {
      running: false,
      port: null,
      url: null,
      error: messageOf(error),
    };
  }
}

async function toggleAiApi(): Promise<void> {
  if (aiApiBusy.value) return;
  aiApiBusy.value = true;
  try {
    const enabled = !aiApi.enabled;
    await saveAiApiConfig({ enabled });
    aiApiStatus.value = await syncAiApiServer();
    aiApi.enabled = enabled;
  } catch (error) {
    aiApiStatus.value = {
      running: false,
      port: null,
      url: null,
      error: messageOf(error),
    };
  } finally {
    aiApiBusy.value = false;
  }
}

async function applyAiApiPort(): Promise<void> {
  const port = Number(aiApi.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    showToast(t('settings.aiApiPortInvalid'));
    void refreshAiApi();
    return;
  }
  if (aiApiBusy.value) return;
  aiApiBusy.value = true;
  try {
    await saveAiApiConfig({ port });
    if (aiApi.enabled) aiApiStatus.value = await syncAiApiServer();
  } catch (error) {
    aiApiStatus.value = {
      running: false,
      port: null,
      url: null,
      error: messageOf(error),
    };
  } finally {
    aiApiBusy.value = false;
  }
}

async function copyAiApiPrompt(): Promise<void> {
  const url = aiApiStatus.value.url ?? `http://127.0.0.1:${aiApi.port}`;
  const copied = await copyText(buildAiPrompt(url, aiApi.token));
  showToast(
    copied ? t('settings.aiApiPromptCopied') : t('settings.aiApiCopyFailed'),
  );
}

async function copyAiApiToken(): Promise<void> {
  const copied = await copyText(aiApi.token);
  showToast(copied ? t('settings.aiApiCopied') : t('settings.aiApiCopyFailed'));
}

async function resetAiApiToken(): Promise<void> {
  if (aiApiBusy.value) return;
  aiApiBusy.value = true;
  try {
    aiApi.token = await regenerateAiApiToken();
    if (aiApi.enabled) aiApiStatus.value = await syncAiApiServer();
  } finally {
    aiApiBusy.value = false;
  }
}

onMounted(() => {
  window.addEventListener('listdungeon-sync-completed', onExternalSync);
  refreshBackupTime();
  void refreshSyncState();
  void refreshData();
  void refreshPlan();
  void refreshTags();
  void settingsStore.load();
  void personalization.init();
  void refreshSystem();
  void refreshAiApi();
});

onUnmounted(() => {
  window.removeEventListener('listdungeon-sync-completed', onExternalSync);
  stopShortcutRecord();
  stopPreviewMusic();
});
</script>

<template>
  <div class="settings-page page-scroll">
    <div class="page-inner">
      <div class="settings-columns">
        <div class="settings-col">
          <section class="panel">
            <div class="panel-title">
              {{ t('settings.studyPlan') }}
              <span v-if="savedHint" class="saved-hint">{{ savedHint }}</span>
            </div>

            <button
              type="button"
              class="setting-row"
              @click="limitDialog = 'new'"
            >
              <span class="setting-label">{{ t('settings.newPerDay') }}</span>
              <span class="setting-value">
                <span class="setting-number">{{ settings.dailyNewLimit }}</span>
                <span class="setting-chevron">
                  <PixelIcon
                    name="chevron-right"
                    :size="14"
                    aria-hidden="true"
                  />
                </span>
              </span>
            </button>
            <div class="preset-row">
              <button
                v-for="preset in newPresets"
                :key="preset.value"
                type="button"
                class="preset-chip"
                :class="{
                  'is-active': settings.dailyNewLimit === preset.value,
                }"
                @click="settingsStore.setDailyNewLimit(preset.value)"
              >
                {{ t(preset.labelKey) }} {{ preset.value }}
              </button>
            </div>
            <div v-if="plan.ready" class="plan-usage">{{ planUsage }}</div>

            <button
              type="button"
              class="setting-row"
              @click="limitDialog = 'review'"
            >
              <span class="setting-label">{{ t('settings.reviewLimit') }}</span>
              <span class="setting-value">
                <span v-if="settings.reviewLimitAuto" class="setting-tag">{{
                  t('settings.auto')
                }}</span>
                <span class="setting-number">{{
                  settings.reviewDailyLimit
                }}</span>
                <span class="setting-chevron">
                  <PixelIcon
                    name="chevron-right"
                    :size="14"
                    aria-hidden="true"
                  />
                </span>
              </span>
            </button>
            <button
              v-if="!settings.reviewLimitAuto"
              type="button"
              class="link-btn"
              @click="settingsStore.setReviewLimitAuto(true)"
            >
              {{ t('settings.restoreAuto') }}
            </button>

            <div class="setting-block">
              <span class="setting-label">{{
                t('settings.targetRetention')
              }}</span>
              <div class="preset-row">
                <button
                  v-for="option in retentionOptions"
                  :key="option.value"
                  type="button"
                  class="preset-chip"
                  :class="{
                    'is-active': settings.targetRetention === option.value,
                  }"
                  @click="settingsStore.setTargetRetention(option.value)"
                >
                  {{ t(option.labelKey) }}
                </button>
              </div>
            </div>

            <div v-if="settingsError" class="setting-error">
              {{ settingsError }}
            </div>
          </section>

          <section class="panel">
            <div class="panel-title">{{ t('settings.data') }}</div>
            <div class="data-stats">
              <div class="data-stat">
                <span class="data-num">{{ formatCount(stats.task) }}</span>
                <span class="data-label">{{ t('settings.statTasks') }}</span>
              </div>
              <div class="data-stat">
                <span class="data-num">{{ formatCount(stats.card) }}</span>
                <span class="data-label">{{ t('settings.statCards') }}</span>
              </div>
              <div class="data-stat">
                <span class="data-num">{{ formatCount(stats.review) }}</span>
                <span class="data-label">{{ t('settings.statReviews') }}</span>
              </div>
            </div>

            <div class="data-row">
              <span class="data-row-label">{{ t('settings.dbSize') }}</span>
              <span class="data-row-value">{{ sizeText }}</span>
            </div>
            <div class="data-row">
              <span class="data-row-label">{{ t('settings.lastBackup') }}</span>
              <span class="data-row-value">{{ lastBackupText }}</span>
            </div>

            <div v-if="dataError" class="setting-error">{{ dataError }}</div>

            <div class="panel-actions">
              <PixelButton
                size="sm"
                :disabled="busy !== ''"
                @click="exportBackup"
              >
                {{
                  busy === 'export'
                    ? t('settings.exporting')
                    : t('settings.exportFile')
                }}
              </PixelButton>
              <PixelButton
                size="sm"
                variant="ghost"
                :disabled="busy !== ''"
                @click="importBackup"
              >
                {{
                  busy === 'import'
                    ? t('settings.importing')
                    : t('settings.importFile')
                }}
              </PixelButton>
              <PixelButton
                size="sm"
                variant="danger"
                :disabled="busy !== ''"
                @click="clearAllData"
              >
                {{
                  busy === 'clear'
                    ? t('settings.clearingShort')
                    : t('settings.clearData')
                }}
              </PixelButton>
            </div>

            <div v-if="dataMessage" class="data-message">{{ dataMessage }}</div>
          </section>

          <section class="panel sync-panel">
            <div class="panel-title">{{ t('settings.syncTitle') }}</div>

            <div class="sync-fields">
              <label class="sync-field is-wide">
                <span class="sync-label">{{ t('settings.syncServer') }}</span>
                <input
                  v-model="webdav.server"
                  class="tag-input"
                  type="url"
                  spellcheck="false"
                  autocomplete="off"
                  :placeholder="t('settings.syncServerPlaceholder')"
                  @change="persistWebDav"
                />
              </label>
              <label class="sync-field">
                <span class="sync-label">{{ t('settings.syncUsername') }}</span>
                <input
                  v-model="webdav.username"
                  class="tag-input"
                  type="text"
                  spellcheck="false"
                  autocomplete="off"
                  @change="persistWebDav"
                />
              </label>
              <label class="sync-field">
                <span class="sync-label">{{ t('settings.syncPassword') }}</span>
                <input
                  v-model="webdav.password"
                  class="tag-input"
                  type="password"
                  autocomplete="new-password"
                  @change="persistWebDav"
                />
              </label>
              <label class="sync-field">
                <span class="sync-label">{{ t('settings.syncFolder') }}</span>
                <input
                  v-model="webdav.folder"
                  class="tag-input"
                  type="text"
                  spellcheck="false"
                  autocomplete="off"
                  @change="persistWebDav"
                />
              </label>
              <label class="sync-field">
                <span class="sync-label">{{
                  t('settings.syncPassphrase')
                }}</span>
                <input
                  v-model="webdav.passphrase"
                  class="tag-input"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="t('settings.syncPassphrasePlaceholder')"
                  @change="persistWebDav"
                />
              </label>
            </div>

            <div class="sync-status">
              <span class="sync-label">{{ t('settings.syncLast') }}</span>
              <span class="data-row-value">{{ syncLastText }}</span>
            </div>

            <div v-if="syncError" class="setting-error">{{ syncError }}</div>
            <div v-if="syncMessage" class="data-message">
              {{ syncMessage }}
            </div>

            <div class="panel-actions">
              <PixelButton
                size="sm"
                variant="ghost"
                :disabled="
                  busy !== '' ||
                  syncBusy !== '' ||
                  !webdav.username ||
                  !webdav.password
                "
                @click="testSync"
              >
                {{
                  syncBusy === 'test'
                    ? t('settings.syncTesting')
                    : t('settings.syncTest')
                }}
              </PixelButton>
              <PixelButton
                size="sm"
                :disabled="
                  busy !== '' ||
                  syncBusy !== '' ||
                  !webdav.username ||
                  !webdav.password
                "
                @click="syncNow"
              >
                {{
                  syncBusy === 'sync'
                    ? t('settings.syncing')
                    : t('settings.syncNow')
                }}
              </PixelButton>
              <PixelButton
                size="sm"
                variant="ghost"
                :disabled="
                  busy !== '' ||
                  syncBusy !== '' ||
                  !webdav.username ||
                  !webdav.password
                "
                @click="rebuildSnapshotNow"
              >
                {{
                  syncBusy === 'snapshot'
                    ? t('settings.syncSnapshotUploading')
                    : t('settings.syncSnapshot')
                }}
              </PixelButton>
            </div>
          </section>

          <section class="panel">
            <div class="panel-title">{{ t('settings.system') }}</div>

            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="autostartEnabled"
              :disabled="!desktopSupported || autostartBusy"
              @click="toggleAutostart"
            >
              <span class="setting-label">{{ t('settings.autostart') }}</span>
              <span
                class="setting-switch"
                :class="{ 'is-on': autostartEnabled }"
              >
                <span class="setting-switch-knob" />
              </span>
            </button>

            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="reminderSound"
              @click="toggleReminderSound"
            >
              <span class="setting-label">{{
                t('settings.reminderSound')
              }}</span>
              <span class="setting-switch" :class="{ 'is-on': reminderSound }">
                <span class="setting-switch-knob" />
              </span>
            </button>

            <div class="shortcut-list">
              <div
                v-for="row in shortcutRows"
                :key="row.action"
                class="shortcut-row"
                :class="{ 'is-failed': !row.ok }"
              >
                <span>{{ row.label }}</span>
                <button
                  type="button"
                  class="shortcut-key"
                  :class="{
                    'is-failed': !row.ok,
                    'is-recording': shortcutRecording === row.action,
                  }"
                  :disabled="!desktopSupported || shortcutBusy"
                  @click="startShortcutRecord(row.action)"
                >
                  {{
                    shortcutRecording === row.action
                      ? t('settings.shortcutRecording')
                      : row.keys
                  }}
                </button>
              </div>
            </div>
            <div v-if="shortcutsFailed" class="setting-error">
              {{ t('settings.shortcutsFailed') }}
            </div>
            <div v-if="shortcutError" class="setting-error">
              {{ shortcutError }}
            </div>
            <div
              v-if="desktopSupported && shortcutsCustomized"
              class="shortcut-actions"
            >
              <PixelButton size="sm" variant="ghost" @click="resetShortcutKeys">
                {{ t('settings.shortcutReset') }}
              </PixelButton>
            </div>

            <div class="setting-block">
              <div class="system-line">
                <span>{{ t('settings.softwareUpdate') }}</span>
                <span>{{
                  t('settings.currentVersion', { version: systemVersion })
                }}</span>
              </div>
              <div class="update-actions">
                <PixelButton
                  size="sm"
                  :disabled="updateBusy !== 'idle'"
                  @click="checkUpdate"
                >
                  {{
                    updateBusy === 'check'
                      ? t('settings.checkingUpdate')
                      : updateBusy === 'install'
                        ? t('settings.installingUpdate')
                        : t('settings.checkUpdate')
                  }}
                </PixelButton>
                <PixelButton
                  v-if="updateInfo"
                  size="sm"
                  variant="ghost"
                  :disabled="updateBusy !== 'idle'"
                  @click="installAvailableUpdate"
                >
                  {{
                    t('settings.installVersion', {
                      version: updateInfo.version,
                    })
                  }}
                </PixelButton>
                <PixelButton
                  size="sm"
                  variant="ghost"
                  @click="openUpdateEndpoint"
                >
                  {{ t('settings.updateSource', { label: endpointLabel }) }}
                </PixelButton>
              </div>
              <div v-if="updateStatus" class="update-status">
                {{ updateStatus }}
              </div>
            </div>
          </section>
        </div>

        <div class="settings-col">
          <section class="panel">
            <div class="panel-title">
              {{ t('settings.tags') }}
              <span v-if="taskTags.length" class="title-count">{{
                taskTags.length
              }}</span>
            </div>
            <form class="tag-create" @submit.prevent="createTag">
              <input
                v-model="newTagName"
                class="tag-input"
                :maxlength="MAX_TASK_TAG_LENGTH"
                :placeholder="t('settings.tagPlaceholder')"
                :aria-label="t('settings.tagName')"
              />
              <button
                type="submit"
                class="tag-add"
                :disabled="tagBusy || !newTagName.trim()"
              >
                {{ t('common.add') }}
              </button>
            </form>

            <div v-if="taskTags.length" class="tag-list">
              <div v-for="tag in visibleTags" :key="tag.name" class="tag-row">
                <span
                  class="tag-dot"
                  :class="`is-${tag.color}`"
                  aria-hidden="true"
                />
                <input
                  v-if="tagEditName === tag.name"
                  v-model="tagEditDraft"
                  class="tag-input tag-edit-input"
                  :maxlength="MAX_TASK_TAG_LENGTH"
                  :aria-label="t('settings.tagRename', { name: tag.name })"
                  @blur="commitTagRename"
                  @keydown.enter.prevent="commitTagRename"
                  @keydown.esc.prevent="cancelTagEdit"
                />
                <button
                  v-else
                  type="button"
                  class="tag-name"
                  :title="t('settings.tagRenameTitle', { name: tag.name })"
                  @click="startTagEdit(tag.name)"
                >
                  {{ tag.name }}
                </button>
                <span
                  class="tag-usage"
                  :title="t('settings.tagUsage', { count: tag.count })"
                >
                  {{ tag.count }}
                </span>
                <div
                  class="tag-colors"
                  role="group"
                  :aria-label="t('settings.tagColor', { name: tag.name })"
                >
                  <button
                    v-for="color in TASK_TAG_COLORS"
                    :key="color"
                    type="button"
                    class="tag-color"
                    :class="[
                      `is-${color}`,
                      { 'is-active': tag.color === color },
                    ]"
                    :aria-label="
                      t('settings.tagColorName', {
                        color: tagColorLabel(color),
                      })
                    "
                    :aria-pressed="tag.color === color"
                    @click="pickTagColor(tag.name, color)"
                  />
                </div>
                <button
                  type="button"
                  class="tag-delete"
                  :aria-label="t('settings.tagDelete', { name: tag.name })"
                  :title="t('settings.tagDeleteTitle')"
                  @click="removeTag(tag.name)"
                >
                  <PixelIcon name="trash" :size="14" aria-hidden="true" />
                </button>
              </div>
            </div>
            <button
              v-if="taskTags.length > TAG_PREVIEW"
              type="button"
              class="link-btn"
              @click="tagsExpanded = !tagsExpanded"
            >
              {{
                tagsExpanded
                  ? t('common.collapse')
                  : t('settings.tagExpand', { count: taskTags.length })
              }}
            </button>
            <div v-if="tagError" class="setting-error">{{ tagError }}</div>
          </section>

          <section class="panel">
            <div class="panel-title">
              {{ t('settings.mottos') }}
              <span class="title-count">{{ mottoItems.length }}</span>
            </div>
            <div v-if="mottoItems.length" class="motto-list">
              <div
                v-for="item in visibleMottos"
                :key="item.id"
                class="motto-row"
              >
                <button
                  type="button"
                  class="motto-text"
                  :title="t('settings.mottoEditTitle', { text: item.text })"
                  @click="openMottoEdit(item)"
                >
                  {{ item.text }}
                </button>
                <button
                  type="button"
                  class="motto-delete"
                  :aria-label="
                    t('settings.mottoDeleteAria', { text: item.text })
                  "
                  :title="t('mottos.delete')"
                  @click="removeMotto(item)"
                >
                  <PixelIcon name="trash" :size="14" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div v-else class="hint">{{ t('settings.mottosEmpty') }}</div>
            <button
              v-if="mottoItems.length > MOTTO_PREVIEW"
              type="button"
              class="link-btn"
              @click="mottosExpanded = !mottosExpanded"
            >
              {{
                mottosExpanded
                  ? t('common.collapse')
                  : t('settings.mottoExpand', { count: mottoItems.length })
              }}
            </button>
            <div class="panel-actions">
              <PixelButton size="sm" @click="openMottoCreate">
                {{ t('settings.mottoAdd') }}
              </PixelButton>
              <button
                v-if="mottoCustomized"
                type="button"
                class="link-btn"
                @click="resetMottos"
              >
                {{ t('settings.mottoRestore') }}
              </button>
            </div>
            <div v-if="mottoError" class="setting-error">{{ mottoError }}</div>
          </section>

          <section class="panel">
            <div class="panel-title">{{ t('settings.appearance') }}</div>
            <div class="option-list">
              <button
                v-for="item in THEME_OPTIONS"
                :key="item.id"
                type="button"
                class="option-row"
                :class="{ 'is-active': theme.theme === item.id }"
                @click="theme.setTheme(item.id)"
              >
                <span class="option-label">{{
                  item.id === 'paper'
                    ? t('common.themePaper')
                    : t('common.themeAdaptly')
                }}</span>
                <span class="option-radio" />
              </button>
            </div>

            <div class="setting-block">
              <span class="setting-label">{{ t('settings.language') }}</span>
              <div class="option-list">
                <button
                  v-for="item in LOCALE_OPTIONS"
                  :key="item.value"
                  type="button"
                  class="option-row"
                  :class="{ 'is-active': locale === item.value }"
                  @click="setLocale(item.value)"
                >
                  <span class="option-label">{{ item.label }}</span>
                  <span class="option-radio" />
                </button>
              </div>
            </div>

            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="isAdventure"
              @click="setAdventure(!isAdventure)"
            >
              <span class="setting-label">{{
                t('settings.adventureMode')
              }}</span>
              <span class="setting-switch" :class="{ 'is-on': isAdventure }">
                <span class="setting-switch-knob" />
              </span>
            </button>

            <div class="setting-block">
              <div class="media-line">
                <span class="setting-label">{{
                  t('settings.backgroundImage')
                }}</span>
                <span
                  class="media-name"
                  :title="background?.name || t('settings.backgroundDefault')"
                >
                  {{ background?.name || t('settings.backgroundDefault') }}
                </span>
                <div class="media-actions">
                  <button
                    type="button"
                    class="media-action is-primary"
                    :disabled="backgroundBusy"
                    @click="chooseBackground"
                  >
                    {{ t('settings.backgroundChoose') }}
                  </button>
                  <button
                    v-if="background"
                    type="button"
                    class="media-action"
                    :disabled="backgroundBusy"
                    @click="clearBackground"
                  >
                    {{ t('settings.backgroundClear') }}
                  </button>
                </div>
              </div>
              <div class="opacity-row">
                <span class="setting-label">{{
                  t('settings.backgroundOpacity')
                }}</span>
                <input
                  v-model.number="backgroundOpacityValue"
                  class="opacity-range"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  :disabled="!background"
                  :aria-label="t('settings.backgroundOpacity')"
                />
                <span class="opacity-value">{{ backgroundOpacity }}%</span>
              </div>
              <div v-if="backgroundError" class="setting-error">
                {{ backgroundError }}
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-title">{{ t('settings.focusMusic') }}</div>

            <div class="media-block">
              <div class="media-line">
                <span class="setting-label">{{ t('settings.workMusic') }}</span>
                <span
                  class="media-name"
                  :title="workMusicName || t('settings.musicDefault')"
                >
                  {{ workMusicName || t('settings.musicDefault') }}
                </span>
                <div class="media-actions">
                  <button
                    type="button"
                    class="media-action is-primary"
                    :disabled="musicBusy !== ''"
                    @click="chooseMusic('work')"
                  >
                    {{ t('settings.musicChoose') }}
                  </button>
                  <button
                    type="button"
                    class="media-action"
                    @click="previewFocusMusic('work')"
                  >
                    {{ t('settings.musicPreview') }}
                  </button>
                  <button
                    v-if="workMusicName"
                    type="button"
                    class="media-action"
                    :title="t('settings.musicClearTitle')"
                    :aria-label="t('settings.musicClearTitle')"
                    :disabled="musicBusy !== ''"
                    @click="clearMusic('work')"
                  >
                    {{ t('settings.musicClear') }}
                  </button>
                </div>
              </div>
            </div>

            <div class="media-block">
              <div class="media-line">
                <span class="setting-label">{{
                  t('settings.breakMusic')
                }}</span>
                <span
                  class="media-name"
                  :title="breakMusicName || t('settings.musicDefault')"
                >
                  {{ breakMusicName || t('settings.musicDefault') }}
                </span>
                <div class="media-actions">
                  <button
                    type="button"
                    class="media-action is-primary"
                    :disabled="musicBusy !== ''"
                    @click="chooseMusic('break')"
                  >
                    {{ t('settings.musicChoose') }}
                  </button>
                  <button
                    type="button"
                    class="media-action"
                    @click="previewFocusMusic('break')"
                  >
                    {{ t('settings.musicPreview') }}
                  </button>
                  <button
                    v-if="breakMusicName"
                    type="button"
                    class="media-action"
                    :title="t('settings.musicClearTitle')"
                    :aria-label="t('settings.musicClearTitle')"
                    :disabled="musicBusy !== ''"
                    @click="clearMusic('break')"
                  >
                    {{ t('settings.musicClear') }}
                  </button>
                </div>
              </div>
            </div>

            <div v-if="musicError" class="setting-error">
              {{ musicError }}
            </div>
          </section>
        </div>

        <div class="settings-col">
          <section class="panel">
            <div class="panel-title">
              {{ t('settings.viewNotesSection') }}
            </div>
            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="questView.quadrantEnabled"
              @click="questView.setQuadrantEnabled(!questView.quadrantEnabled)"
            >
              <span class="setting-label">{{ t('settings.quadrant') }}</span>
              <span
                class="setting-switch"
                :class="{ 'is-on': questView.quadrantEnabled }"
              >
                <span class="setting-switch-knob" />
              </span>
            </button>

            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="notesEnabled"
              @click="setNotesEnabled(!notesEnabled)"
            >
              <span class="setting-label">{{ t('note.settings') }}</span>
              <span class="setting-switch" :class="{ 'is-on': notesEnabled }">
                <span class="setting-switch-knob" />
              </span>
            </button>
          </section>

          <section class="panel">
            <div class="panel-title">{{ t('settings.aiApi') }}</div>
            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="aiApi.enabled"
              :disabled="aiApiBusy"
              @click="toggleAiApi"
            >
              <span class="setting-label">{{
                t('settings.aiApiEnabled')
              }}</span>
              <span class="setting-switch" :class="{ 'is-on': aiApi.enabled }">
                <span class="setting-switch-knob" />
              </span>
            </button>

            <div class="data-row">
              <span class="data-row-label">{{ t('settings.aiApiPort') }}</span>
              <input
                v-model.number="aiApi.port"
                class="tag-input ai-api-port"
                type="number"
                min="1024"
                max="65535"
                :aria-label="t('settings.aiApiPort')"
                @change="applyAiApiPort"
                @keydown.enter.prevent="applyAiApiPort"
              />
            </div>

            <div class="data-row">
              <span class="data-row-label">{{ t('settings.aiApiToken') }}</span>
              <code class="ai-api-token">{{ aiApi.token }}</code>
            </div>

            <div v-if="aiApiStatus.url" class="ai-api-url">
              {{ aiApiStatus.url }}
            </div>

            <div class="panel-actions">
              <PixelButton size="sm" @click="copyAiApiPrompt">
                {{ t('settings.aiApiCopyPrompt') }}
              </PixelButton>
              <PixelButton size="sm" variant="ghost" @click="copyAiApiToken">
                {{ t('settings.aiApiCopyToken') }}
              </PixelButton>
              <PixelButton
                size="sm"
                variant="ghost"
                :disabled="aiApiBusy"
                @click="resetAiApiToken"
              >
                {{ t('settings.aiApiResetToken') }}
              </PixelButton>
            </div>

            <div v-if="aiApiStatus.error" class="setting-error">
              {{ aiApiStatus.error }}
            </div>
          </section>

          <section class="panel">
            <div class="panel-title">{{ t('settings.aiCoach') }}</div>
            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="aiCoachEnabled"
              @click="toggleAiCoach"
            >
              <span class="setting-label">{{
                t('settings.aiCoachEnabled')
              }}</span>
              <span class="setting-switch" :class="{ 'is-on': aiCoachEnabled }">
                <span class="setting-switch-knob" />
              </span>
            </button>

            <div v-if="aiCoachEnabled" class="sync-fields">
              <label class="sync-field is-wide">
                <span class="sync-label">{{
                  t('settings.aiCoachEndpoint')
                }}</span>
                <input
                  v-model="aiCoachPrefs.endpoint"
                  class="tag-input"
                  type="url"
                  spellcheck="false"
                  autocomplete="off"
                  @change="saveAiCoachPrefs"
                  @keydown.enter.prevent="saveAiCoachPrefs"
                />
              </label>
              <label class="sync-field">
                <span class="sync-label">{{ t('settings.aiCoachModel') }}</span>
                <input
                  v-model="aiCoachPrefs.model"
                  class="tag-input"
                  type="text"
                  spellcheck="false"
                  autocomplete="off"
                  @change="saveAiCoachPrefs"
                  @keydown.enter.prevent="saveAiCoachPrefs"
                />
              </label>
              <label class="sync-field">
                <span class="sync-label">{{ t('settings.aiCoachKey') }}</span>
                <input
                  v-model="aiCoachPrefs.apiKey"
                  class="tag-input"
                  type="password"
                  autocomplete="new-password"
                  @change="saveAiCoachPrefs"
                  @keydown.enter.prevent="saveAiCoachPrefs"
                />
              </label>
            </div>

            <div v-if="aiCoachEnabled" class="sync-fields">
              <label class="sync-field is-wide">
                <span class="sync-label">{{ t('settings.asrProvider') }}</span>
                <select
                  :value="aiCoachPrefs.asrProvider"
                  class="tag-input"
                  @change="onAsrProviderChange"
                >
                  <option value="cloud">{{ t('settings.asrCloud') }}</option>
                  <option value="local">{{ t('settings.asrLocal') }}</option>
                  <option value="local-stream">
                    {{ t('settings.asrLocalStream') }}
                  </option>
                </select>
              </label>
              <label class="sync-field">
                <span class="sync-label">{{
                  t('settings.aiCoachDailyCap')
                }}</span>
                <input
                  v-model.number="aiCoachPrefs.dailyRequestCap"
                  class="tag-input"
                  type="number"
                  min="1"
                  max="9999"
                  step="1"
                  @change="saveAiCoachPrefs"
                  @keydown.enter.prevent="saveAiCoachPrefs"
                />
              </label>
            </div>

            <template
              v-if="aiCoachEnabled && aiCoachPrefs.asrProvider === 'local'"
            >
              <div class="data-row">
                <span class="data-row-label">{{ t('settings.asrModel') }}</span>
                <span class="data-row-value">
                  {{
                    asrModel.installed
                      ? formatBytes(asrModel.size)
                      : t('settings.asrNotInstalled')
                  }}
                </span>
              </div>
              <div class="panel-actions">
                <PixelButton
                  v-if="!asrModel.installed"
                  size="sm"
                  :disabled="asrModel.busy"
                  @click="startAsrDownload"
                >
                  {{
                    asrModel.busy
                      ? t('settings.asrDownloading', {
                          percent: asrModel.percent,
                        })
                      : t('settings.asrDownload')
                  }}
                </PixelButton>
                <button
                  v-if="asrModel.busy"
                  type="button"
                  class="link-btn"
                  @click="cancelAsrDownload"
                >
                  {{ t('settings.asrCancel') }}
                </button>
                <PixelButton
                  v-else-if="asrModel.installed"
                  size="sm"
                  variant="ghost"
                  @click="removeAsrModel"
                >
                  {{ t('settings.asrDelete') }}
                </PixelButton>
              </div>
            </template>

            <template
              v-if="
                aiCoachEnabled && aiCoachPrefs.asrProvider === 'local-stream'
              "
            >
              <div class="data-row">
                <span class="data-row-label">{{ t('settings.asrModel') }}</span>
                <span class="data-row-value">
                  {{
                    streamModel.installed
                      ? formatBytes(streamModel.size)
                      : t('settings.asrNotInstalled')
                  }}
                </span>
              </div>
              <div class="panel-actions">
                <PixelButton
                  v-if="!streamModel.installed"
                  size="sm"
                  :disabled="streamModel.busy"
                  @click="startStreamDownload"
                >
                  {{
                    streamModel.busy
                      ? t('settings.asrStreamDownloading', {
                          percent: streamModel.percent,
                        })
                      : t('settings.asrStreamDownload')
                  }}
                </PixelButton>
                <button
                  v-if="streamModel.busy"
                  type="button"
                  class="link-btn"
                  @click="cancelStreamDownload"
                >
                  {{ t('settings.asrCancel') }}
                </button>
                <PixelButton
                  v-else-if="streamModel.installed"
                  size="sm"
                  variant="ghost"
                  @click="removeStreamModel"
                >
                  {{ t('settings.asrStreamDelete') }}
                </PixelButton>
              </div>
            </template>

            <div v-if="aiCoachEnabled" class="panel-actions">
              <PixelButton
                size="sm"
                :disabled="aiCoachBusy || !aiCoachConfigured"
                @click="testAiCoach"
              >
                {{
                  aiCoachBusy
                    ? t('settings.aiCoachTesting')
                    : t('settings.aiCoachTest')
                }}
              </PixelButton>
              <PixelButton
                size="sm"
                variant="ghost"
                @click="clearAiCoachRecords"
              >
                {{ t('settings.aiCoachClear') }}
              </PixelButton>
            </div>
          </section>

          <section class="panel">
            <div class="panel-title">
              {{ t('settings.aiUsage') }}
              <span class="panel-hint">{{
                t('settings.aiUsageEstimate')
              }}</span>
            </div>

            <div class="usage-grid">
              <div
                v-for="item in usagePeriods"
                :key="item.key"
                class="usage-item"
              >
                <div class="usage-item-head">
                  <span class="usage-item-label">{{ item.label }}</span>
                  <span class="usage-item-cost">{{
                    formatCny(item.cost.total)
                  }}</span>
                </div>
                <div class="usage-item-sub">
                  {{
                    t('settings.aiUsageRequests', {
                      count: item.summary.requests,
                    })
                  }}
                  · {{ usageTokens(item.summary) }} tokens ·
                  {{
                    t('settings.aiUsageAsr', {
                      minutes: usageMinutes(item.summary.cloudAsrMs),
                    })
                  }}
                </div>
              </div>
            </div>

            <div class="usage-breakdown">
              <div class="usage-breakdown-title">
                {{ t('settings.aiUsageMonth') }}
              </div>
              <div class="data-row">
                <span class="data-row-label">{{
                  t('settings.aiUsageCoach')
                }}</span>
                <span class="data-row-value">
                  {{ formatCny(usageBreakdown.cost.coach) }} ·
                  {{
                    usageTokens({
                      inputTokens: usageBreakdown.summary.coachInputTokens,
                      outputTokens: usageBreakdown.summary.coachOutputTokens,
                    })
                  }}
                  tokens
                </span>
              </div>
              <div class="data-row">
                <span class="data-row-label">{{
                  t('settings.aiUsageCorrection')
                }}</span>
                <span class="data-row-value">
                  {{ formatCny(usageBreakdown.cost.correction) }} ·
                  {{
                    usageTokens({
                      inputTokens: usageBreakdown.summary.correctionInputTokens,
                      outputTokens:
                        usageBreakdown.summary.correctionOutputTokens,
                    })
                  }}
                  tokens
                </span>
              </div>
              <div class="data-row">
                <span class="data-row-label">{{
                  t('settings.aiUsageCloudAsr')
                }}</span>
                <span class="data-row-value">
                  {{ formatCny(usageBreakdown.cost.cloudAsr) }} ·
                  {{
                    t('settings.aiUsageMinutes', {
                      minutes: usageMinutes(usageBreakdown.summary.cloudAsrMs),
                    })
                  }}
                </span>
              </div>
              <div class="data-row">
                <span class="data-row-label">{{
                  t('settings.aiUsageLocalAsr')
                }}</span>
                <span class="data-row-value">
                  {{ t('settings.aiUsageFree') }} ·
                  {{
                    t('settings.aiUsageMinutes', {
                      minutes: usageMinutes(usageBreakdown.summary.localAsrMs),
                    })
                  }}
                </span>
              </div>
            </div>

            <div class="sync-fields usage-prices">
              <label class="sync-field">
                <span class="sync-label">{{
                  t('settings.aiUsageInputPrice')
                }}</span>
                <input
                  v-model.number="aiCoachPrefs.pricing.inputPerMillion"
                  class="tag-input"
                  type="number"
                  min="0"
                  step="0.01"
                  @change="saveAiCoachPrefs"
                />
              </label>
              <label class="sync-field">
                <span class="sync-label">{{
                  t('settings.aiUsageOutputPrice')
                }}</span>
                <input
                  v-model.number="aiCoachPrefs.pricing.outputPerMillion"
                  class="tag-input"
                  type="number"
                  min="0"
                  step="0.01"
                  @change="saveAiCoachPrefs"
                />
              </label>
              <label class="sync-field">
                <span class="sync-label">{{
                  t('settings.aiUsageAsrPrice')
                }}</span>
                <input
                  v-model.number="aiCoachPrefs.pricing.asrPerMinute"
                  class="tag-input"
                  type="number"
                  min="0"
                  step="0.01"
                  @change="saveAiCoachPrefs"
                />
              </label>
            </div>

            <div class="panel-actions">
              <button type="button" class="link-btn" @click="resetUsagePricing">
                {{ t('settings.aiUsageResetPrices') }}
              </button>
              <button type="button" class="link-btn" @click="resetUsageStats">
                {{ t('settings.aiUsageReset') }}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>

    <PromptDialog
      :visible="updateEndpointDialog"
      :title="t('settings.updateSourceTitle')"
      :text-value="updateEndpointInput"
      :placeholder="t('settings.updateSourcePlaceholder')"
      :confirm-text="t('settings.saving')"
      :maxlength="2048"
      allow-empty
      @close="updateEndpointDialog = false"
      @confirm-text="saveUpdateEndpoint"
    />

    <PromptDialog
      :visible="limitDialog !== ''"
      mode="number"
      :title="
        limitDialog === 'review'
          ? t('settings.limitReviewTitle')
          : t('settings.limitNewTitle')
      "
      :number-value="limitDialogValue"
      :max="limitDialog === 'review' ? 1000 : 100"
      :unit="t('settings.limitUnit')"
      @close="limitDialog = ''"
      @confirm-number="saveLimit"
    />

    <PromptDialog
      :visible="mottoDialogVisible"
      :title="
        mottoEditId
          ? t('settings.mottoDialogEdit')
          : t('settings.mottoDialogAdd')
      "
      :text-value="mottoDraft"
      :placeholder="t('settings.mottoLimit')"
      :maxlength="MAX_MOTTO_LENGTH"
      :confirm-text="t('settings.saving')"
      @close="mottoDialogVisible = false"
      @confirm-text="saveMotto"
    />

    <LdToast v-if="toast" :text="toast.text" />
  </div>
</template>

<style scoped>
.settings-page {
  --ld-page-max: 1180px;
  height: 100%;
}

.settings-columns {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--ld-space-14);
  align-items: start;
}

.settings-col {
  display: grid;
  gap: var(--ld-space-14);
  align-content: start;
  min-width: 0;
}

.settings-columns .panel {
  min-width: 0;
  margin-top: 0;
}

/* 两列：学习 / 数据 / 同步 / 系统在左，AI 与视图在右；
   标签、励志、外观、专注音乐横跨底部并排。 */
@media (max-width: 1140px) {
  .settings-columns {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .settings-col:nth-child(1) {
    grid-column: 1;
    grid-row: 1;
  }

  .settings-col:nth-child(3) {
    grid-column: 2;
    grid-row: 1;
  }

  .settings-col:nth-child(2) {
    grid-column: 1 / -1;
    grid-row: 2;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 880px) {
  .settings-columns {
    grid-template-columns: 1fr;
  }

  .settings-col:nth-child(1),
  .settings-col:nth-child(2),
  .settings-col:nth-child(3) {
    grid-column: auto;
    grid-row: auto;
    grid-template-columns: 1fr;
  }

  /* 窄屏单列时，AI 与视图排在内容管理（标签 / 励志 / 外观 / 音乐）之前。 */
  .settings-col:nth-child(2) {
    order: 3;
  }

  .settings-col:nth-child(3) {
    order: 2;
  }
}

.title-count {
  margin-left: auto;
  font-size: var(--ld-fs-micro);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.saved-hint {
  margin-left: var(--ld-space-8);
  font-size: var(--ld-fs-micro);
  font-weight: 400;
  color: var(--ld-accent);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: var(--ld-space-10) 0;
  background: none;
  border: 0;
  border-top: 1px dashed var(--ld-line);
  font: inherit;
  line-height: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.panel-title + .setting-row {
  padding-top: 0;
  border-top: none;
}

.setting-block {
  padding: var(--ld-space-10) 0;
  border-top: 1px dashed var(--ld-line);
}

.setting-label {
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
}

.setting-value {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-muted);
}

.setting-number {
  font-size: var(--ld-fs-body);
  font-weight: 700;
  color: var(--ld-accent-deep);
}

.setting-chevron {
  display: inline-flex;
  color: var(--ld-muted);
}

.setting-chevron :deep(.pxi) {
  background-color: currentColor;
}

.setting-tag {
  padding: 1px 6px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  border: 1px solid var(--ld-line);
  border-radius: 999px;
}

.preset-row {
  display: flex;
  gap: 6px;
  margin-top: var(--ld-space-8);
}

.preset-chip {
  min-height: 28px;
  padding: 0 var(--ld-space-10);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font-size: var(--ld-fs-caption);
  color: var(--ld-ink);
  cursor: pointer;
}

.preset-chip.is-active {
  background-color: var(--ld-accent-soft);
  box-shadow: inset 0 0 0 2px var(--ld-accent);
}

.plan-usage {
  margin-top: var(--ld-space-8);
  margin-bottom: var(--ld-space-10);
  font-size: var(--ld-fs-note);
  color: var(--ld-muted);
}

.link-btn {
  align-self: flex-start;
  padding: 0;
  margin-top: 6px;
  background: transparent;
  border: none;
  font-size: var(--ld-fs-note);
  color: var(--ld-accent-deep);
  cursor: pointer;
  text-decoration: underline;
}

.setting-error {
  margin-top: var(--ld-space-8);
  font-size: var(--ld-fs-note);
  color: var(--ld-danger-text);
}

.option-list {
  display: flex;
  flex-direction: column;
}

.option-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 38px;
  padding: 0 4px;
  background: transparent;
  border: none;
  border-top: 1px dashed var(--ld-line);
  text-align: left;
  cursor: pointer;
}

.option-row:first-child {
  border-top: none;
}

.option-label {
  font-size: var(--ld-fs-body);
  color: var(--ld-ink);
}

.option-row.is-active .option-label {
  font-weight: 700;
}

.option-radio {
  width: 18px;
  height: 18px;
  background-color: var(--ld-surface);
  border: 2px solid var(--ld-accent);
  border-radius: 999px;
}

.option-row.is-active .option-radio {
  background-color: var(--ld-accent);
  box-shadow: inset 0 0 0 4px var(--ld-surface);
}

.setting-switch {
  position: relative;
  width: 42px;
  height: 22px;
  background-color: var(--ld-track);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: 999px;
  transition: background-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.setting-switch-knob {
  position: absolute;
  top: 50%;
  left: calc(4px - var(--ld-stroke-w));
  width: 14px;
  height: 14px;
  background-color: var(--ld-surface);
  border-radius: 999px;
  transform: translateY(-50%);
  transition: transform var(--ld-dur-move) var(--ld-ease-travel);
}

.setting-switch.is-on {
  background-color: var(--ld-accent);
}

.setting-switch.is-on .setting-switch-knob {
  transform: translate(20px, -50%);
}

.panel-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ld-space-8);
  margin-top: var(--ld-space-12);
}

.panel-actions .link-btn {
  margin-top: 0;
}

.data-row .ai-api-port {
  flex: none;
  width: 96px;
  text-align: right;
}

.ai-api-token {
  min-width: 0;
  font-family: var(--ld-font-mono, ui-monospace, monospace);
  font-size: var(--ld-fs-note);
  color: var(--ld-ink);
  word-break: break-all;
  text-align: right;
}

.ai-api-url {
  margin-top: var(--ld-space-6);
  font-family: var(--ld-font-mono, ui-monospace, monospace);
  font-size: var(--ld-fs-note);
  color: var(--ld-muted);
  word-break: break-all;
}

.setting-row:disabled {
  cursor: default;
  opacity: 0.6;
}

.system-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--ld-space-12);
  padding: 7px 0;
  border-top: 1px dashed var(--ld-line);
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
}

.system-line > :last-child {
  color: var(--ld-muted);
  text-align: right;
}

.shortcut-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 0;
  border-top: 1px dashed var(--ld-line);
}

.shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-12);
  font-size: var(--ld-fs-caption);
  color: var(--ld-text);
}

.shortcut-row kbd,
.shortcut-key {
  padding: 1px 6px;
  font-family: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border: 1px solid var(--ld-accent);
  border-radius: var(--ld-radius);
}

.shortcut-key {
  cursor: pointer;
}

.shortcut-key:disabled {
  cursor: default;
}

.shortcut-key.is-failed {
  color: var(--ld-danger);
  background-color: var(--ld-danger-soft);
  border-color: var(--ld-danger);
}

.shortcut-key.is-recording {
  color: var(--ld-on-accent);
  background-color: var(--ld-accent);
  border-color: var(--ld-accent-deep);
}

.shortcut-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--ld-space-8);
}

.update-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ld-space-8);
  margin-top: var(--ld-space-8);
}

.update-status {
  margin-top: 6px;
  font-size: var(--ld-fs-note);
  line-height: 1.5;
  color: var(--ld-muted);
}

.data-stats {
  display: flex;
  border-top: 1px dashed var(--ld-line);
}

.data-stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: var(--ld-space-10) 0;
}

.data-stat + .data-stat {
  border-left: 1px dashed var(--ld-line);
}

.data-num {
  font-size: var(--ld-fs-number);
  font-weight: 700;
  color: var(--ld-ink);
}

.data-label {
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.data-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--ld-space-8) 0;
  border-top: 1px dashed var(--ld-line);
}

.data-row-label {
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text);
}

.data-row-value {
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
}

.data-message {
  margin-top: var(--ld-space-8);
  font-size: var(--ld-fs-note);
  line-height: 1.5;
  color: var(--ld-success);
}

/* ---------- WebDAV 同步 ---------- */

.sync-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--ld-space-10) var(--ld-space-12);
  margin-top: var(--ld-space-10);
}

.sync-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.sync-field.is-wide {
  grid-column: 1 / -1;
}

.sync-label {
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.sync-field .tag-input {
  width: 100%;
  flex: none;
}

.sync-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-12);
  padding: var(--ld-space-10) 0 0;
  margin-top: var(--ld-space-10);
  border-top: 1px dashed var(--ld-line);
}

/* ---------- 标签管理 ---------- */

.tag-create {
  display: flex;
  gap: 6px;
  margin-top: 4px;
}

.tag-input {
  flex: 1;
  min-width: 0;
  padding: 5px var(--ld-space-8);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
}

.tag-input::placeholder {
  color: var(--ld-faint);
}

.tag-add {
  flex: none;
  padding: 0 var(--ld-space-12);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-ink);
  cursor: pointer;
}

.tag-add:disabled {
  color: var(--ld-faint);
  cursor: default;
}

.tag-list {
  margin-top: 4px;
}

.tag-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 0;
  border-top: 1px dashed var(--ld-line);
}

.tag-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  padding: 3px 0;
  background: none;
  border: 0;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: text;
}

.tag-edit-input {
  flex: 1;
}

.tag-usage {
  flex: none;
  min-width: 14px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
  text-align: right;
}

.tag-colors {
  display: flex;
  flex: none;
  gap: 4px;
}

.tag-color {
  width: 14px;
  height: 14px;
  padding: 0;
  background-color: var(--ld-tag-auto);
  border: 1px solid transparent;
  border-radius: 2px;
  cursor: pointer;
}

.tag-color.is-red {
  background-color: var(--ld-tag-red);
}

.tag-color.is-orange {
  background-color: var(--ld-tag-orange);
}

.tag-color.is-yellow {
  background-color: var(--ld-tag-yellow);
}

.tag-color.is-green {
  background-color: var(--ld-tag-green);
}

.tag-color.is-blue {
  background-color: var(--ld-tag-blue);
}

.tag-color.is-purple {
  background-color: var(--ld-tag-purple);
}

.tag-color.is-active {
  outline: 1px solid var(--ld-ink);
  outline-offset: 1px;
}

.tag-delete {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: none;
  border: 0;
  border-radius: 2px;
  color: var(--ld-muted);
  cursor: pointer;
}

.tag-delete:hover {
  color: var(--ld-danger);
}

.tag-delete :deep(.pxi) {
  background-color: currentColor;
}

/* ---------- 励志语句 ---------- */

.motto-list {
  margin-top: 4px;
}

.motto-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 0;
  border-top: 1px dashed var(--ld-line);
}

.motto-text {
  flex: 1;
  min-width: 0;
  padding: 0;
  background: none;
  border: 0;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.5;
  color: var(--ld-ink);
  text-align: left;
  word-break: break-word;
  cursor: text;
}

.motto-text:hover {
  color: var(--ld-accent-deep);
}

.motto-delete {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: none;
  border: 0;
  border-radius: 2px;
  color: var(--ld-muted);
  cursor: pointer;
}

.motto-delete:hover {
  color: var(--ld-danger);
}

.motto-delete :deep(.pxi) {
  background-color: currentColor;
}

/* ---------- 自定义背景与专注音乐 ---------- */

.media-block {
  padding: var(--ld-space-10) 0;
  border-top: 1px dashed var(--ld-line);
}

.panel-title + .media-block {
  padding-top: 0;
  border-top: none;
}

.media-line {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
  min-height: 26px;
}

.media-line .setting-label {
  flex: none;
}

.media-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.media-action {
  min-height: 24px;
  padding: 0 var(--ld-space-8);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-ink);
  white-space: nowrap;
  cursor: pointer;
}

.media-action.is-primary {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
}

.media-action:disabled {
  cursor: default;
  opacity: 0.55;
}

.opacity-row {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
  margin-top: var(--ld-space-10);
}

.opacity-range {
  flex: 1;
  min-width: 0;
  accent-color: var(--ld-accent);
  cursor: pointer;
}

.opacity-range:disabled {
  cursor: default;
  opacity: 0.4;
}

.opacity-value {
  flex: none;
  min-width: 34px;
  font-size: var(--ld-fs-caption);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
  text-align: right;
}

/* ---------- AI 用量与费用 ---------- */

.usage-grid {
  display: flex;
  flex-direction: column;
  margin-top: var(--ld-space-10);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
}

.usage-item {
  padding: var(--ld-space-8) var(--ld-space-12);
}

.usage-item + .usage-item {
  border-top: 1px dashed var(--ld-line);
}

.usage-item-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--ld-space-10);
}

.usage-item-label {
  font-size: var(--ld-fs-caption);
  color: var(--ld-text);
}

.usage-item-cost {
  font-size: var(--ld-fs-number);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--ld-accent-deep);
}

.usage-item-sub {
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  line-height: 1.5;
  color: var(--ld-muted);
}

.usage-breakdown {
  margin-top: var(--ld-space-10);
}

.usage-breakdown-title {
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

.usage-prices {
  margin-top: var(--ld-space-10);
}
</style>
