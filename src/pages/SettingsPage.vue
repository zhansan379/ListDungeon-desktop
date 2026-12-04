<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { storeToRefs } from 'pinia';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PromptDialog from '@/components/PromptDialog.vue';
import LdToast from '@/components/LdToast.vue';
import { useThemeStore, THEME_OPTIONS } from '@/stores/theme';
import { useSettingsStore } from '@/stores/settings';
import { useQuestViewPrefsStore } from '@/stores/questViewPrefs';
import { useMottoStore, type MottoItem } from '@/stores/motto';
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
  TASK_TAG_COLOR_LABELS,
  type TaskTagColor,
  normalizeTaskTagName,
} from '@/domain/taskMeta';
import { reloadTaskTags } from '@/composables/useTaskTags';
import { notifyQuestsChanged } from '@/platform/questSync';
import {
  exportBackupFile,
  makeBackupFilename,
  markBackupExported,
  pickBackupFile,
  readLastBackupAt,
} from '@/platform/backup';
import { confirmModal } from '@/platform/confirm';
import { APP_VERSION } from '@/platform/appContext';
import {
  getAutostartEnabled,
  isDesktopSystemSupported,
  readSystemInfo,
  setAutostartEnabled,
  SHORTCUT_MAIN,
  SHORTCUT_WIDGET,
  SHORTCUT_TASK_SWITCHER,
  SHORTCUT_FOCUS_TOGGLE,
  SHORTCUT_FOCUS_FINISH,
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
import { formatBytes, formatCount, formatDateTime } from '@/ui/display';
import { messageOf } from '@/utils/error';
import { useToast } from '@/composables/useToast';

const theme = useThemeStore();
const settingsStore = useSettingsStore();
const questView = useQuestViewPrefsStore();
const mottoStore = useMottoStore();
const { items: mottoItems, customized: mottoCustomized } =
  storeToRefs(mottoStore);
const { toast, showToast } = useToast();

const {
  settings,
  error: settingsError,
  savedHint,
} = storeToRefs(settingsStore);

const busy = ref<'' | 'export' | 'import' | 'clear'>('');
const desktopSupported = isDesktopSystemSupported();
const autostartEnabled = ref(false);
const autostartBusy = ref(false);
const systemVersion = ref(APP_VERSION);
const shortcuts = ref<string[]>([]);
const shortcutRows = [
  { label: '显示/隐藏主窗口', keys: SHORTCUT_MAIN },
  { label: '显示/隐藏待办悬浮窗', keys: SHORTCUT_WIDGET },
  { label: '全屏切换任务', keys: SHORTCUT_TASK_SWITCHER },
  { label: '暂停 / 继续专注', keys: SHORTCUT_FOCUS_TOGGLE },
  { label: '结束当前专注', keys: SHORTCUT_FOCUS_FINISH },
];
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
const lastBackupText = ref('—');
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
    mottoError.value = '内容为空或与已有语句重复';
    return;
  }
  mottoError.value = '';
  mottoDialogVisible.value = false;
  mottosExpanded.value = true;
  showToast(mottoEditId.value ? '已保存' : '已添加');
}

async function removeMotto(item: MottoItem): Promise<void> {
  if (mottoItems.value.length <= 1) {
    mottoError.value = '至少保留一句励志语句';
    return;
  }
  const ok = await confirmModal({
    title: '删除励志语句',
    content: `「${item.text}」删除后不可恢复。`,
    confirmText: '删除',
  });
  if (!ok) return;
  if (!mottoStore.remove(item.id)) {
    mottoError.value = '至少保留一句励志语句';
    return;
  }
  mottoError.value = '';
}

async function resetMottos(): Promise<void> {
  const ok = await confirmModal({
    title: '恢复默认语句',
    content: '会用内置的 12 句替换当前列表，自定义内容将丢失。',
    confirmText: '恢复默认',
  });
  if (!ok) return;
  mottoStore.reset();
  mottoError.value = '';
  showToast('已恢复默认语句');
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
    tagError.value = '这个标签已经存在';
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
    title: '删除标签',
    content: target?.count
      ? `删除「${name}」会同时从 ${target.count} 个任务上移除，标签本身也不再保留。`
      : `「${name}」还没有任务使用，删除后不可恢复。`,
    confirmText: '删除',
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
  { value: 0.85, label: '0.85 轻松' },
  { value: 0.9, label: '0.90 均衡' },
  { value: 0.95, label: '0.95 稳固' },
];

const newPresets = [
  { value: 5, label: '轻松' },
  { value: 10, label: '标准' },
  { value: 20, label: '冲刺' },
];

const limitDialogValue = computed(() =>
  limitDialog.value === 'review'
    ? settings.value.reviewDailyLimit
    : settings.value.dailyNewLimit,
);

const planUsage = computed(() => {
  const parts = [
    `今日新学 ${plan.newLearned}/${settings.value.dailyNewLimit}`,
    `复习 ${plan.reviewed}/${settings.value.reviewDailyLimit}`,
  ];
  if (plan.newPoolCount > 0) parts.push(`排队 ${plan.newPoolCount}`);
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
  const last = readLastBackupAt();
  lastBackupText.value = last ? formatDateTime(last) : '从未备份';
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
  dataMessage.value = '正在生成备份…';
  try {
    const db = await getDatabase();
    const bundle = await exportBundle(db, makeCommandContext());
    const json = serializeBundle(bundle);
    const location = await exportBackupFile(makeBackupFilename(), json);
    if (!location) {
      dataMessage.value = '已取消导出';
      return;
    }
    markBackupExported();
    refreshBackupTime();
    dataMessage.value = `已导出 ${bundle.data.task.length} 个任务、${bundle.data.card.length} 张卡、${bundle.data.actionEvent.length} 条记录 · ${formatBytes(json.length)}`;
  } catch (error) {
    dataMessage.value = `导出失败：${messageOf(error)}`;
  } finally {
    busy.value = '';
  }
}

function importErrorText(error: unknown): string {
  if (error instanceof SyntaxError) return '文件不是有效的 JSON';
  const message = messageOf(error);
  if (message === 'IMPORT_FORMAT_INVALID') return '这不是 ListDungeon 备份文件';
  if (message === 'IMPORT_DATA_MISSING') return '备份文件缺少数据';
  if (message.startsWith('IMPORT_DATA_INVALID'))
    return '备份文件的数据格式不正确';
  if (message.startsWith('IMPORT_SCHEMA_UNSUPPORTED')) {
    return '备份来自更新的版本，请先升级应用';
  }
  return message;
}

async function importBackup(): Promise<void> {
  if (busy.value) return;
  busy.value = 'import';
  dataMessage.value = '选择备份文件…';
  try {
    const picked = await pickBackupFile();
    if (!picked) {
      dataMessage.value = '已取消导入';
      return;
    }
    const bundle = parseBundle(picked.text);
    const ok = await confirmModal({
      title: '导入数据',
      content: `将合并 ${bundle.data.task.length} 个任务、${bundle.data.card.length} 张卡。重复记录不会重复发经验。`,
      confirmText: '导入',
    });
    if (!ok) {
      dataMessage.value = '已取消导入';
      return;
    }
    const db = await getDatabase();
    const summary = await importBundle(db, bundle, 'merge');
    dataMessage.value = `导入完成：新记录 ${summary.eventsAdded} 条，复习 ${summary.reviewsAdded} 条，更新 ${summary.entitiesUpdated} 项`;
    await refreshData();
    await refreshPlan();
  } catch (error) {
    dataMessage.value = `导入失败：${importErrorText(error)}`;
  } finally {
    busy.value = '';
  }
}

async function clearAllData(): Promise<void> {
  if (busy.value) return;
  const ok = await confirmModal({
    title: '清空全部数据',
    content:
      '会删除所有任务、技能卡、复习、专注和成长记录；学习计划、外观等设置会保留。此操作不可恢复，建议先导出备份。',
    confirmText: '清空数据',
    danger: true,
  });
  if (!ok) return;

  busy.value = 'clear';
  dataMessage.value = '正在清空数据…';
  try {
    const db = await getDatabase();
    await resetUserData(db);
    dataMessage.value = '已清空，正在重新加载…';
    window.location.reload();
  } catch (errorValue) {
    dataMessage.value = `清空失败：${messageOf(errorValue)}`;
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
  else updateStatus.value = '修改开机自启失败';
  autostartBusy.value = false;
}

function openUpdateEndpoint(): void {
  if (!updateSupported()) {
    updateStatus.value = '仅桌面端支持自动更新';
    return;
  }
  updateEndpointInput.value = getUpdateEndpoint();
  updateEndpointDialog.value = true;
}

function saveUpdateEndpoint(value: string): void {
  setUpdateEndpoint(value);
  endpointLabel.value = updateEndpointLabel();
  updateEndpointDialog.value = false;
  updateStatus.value = value.trim() ? '更新源已保存' : '已清除更新源';
  updateInfo.value = null;
}

async function checkUpdate(): Promise<void> {
  if (updateBusy.value !== 'idle') return;
  if (!updateSupported()) {
    updateStatus.value = '仅桌面端支持自动更新';
    return;
  }
  if (!getUpdateEndpoint()) {
    openUpdateEndpoint();
    updateStatus.value = '先设置更新源';
    return;
  }
  updateBusy.value = 'check';
  updateStatus.value = '正在检查更新…';
  updateInfo.value = null;
  try {
    const info = await checkForUpdate();
    updateInfo.value = info;
    updateStatus.value = info
      ? `发现新版本 v${info.version}`
      : '已经是最新版本';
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
    title: '安装更新',
    content: `将下载并安装 v${info.version}，应用会自动重启。`,
    confirmText: '下载并安装',
  });
  if (!ok) return;
  updateBusy.value = 'install';
  updateStatus.value = '正在下载并安装…';
  try {
    await installUpdate();
  } catch (error) {
    updateStatus.value = updateErrorText(error);
    updateBusy.value = 'idle';
  }
}

onMounted(() => {
  refreshBackupTime();
  void refreshData();
  void refreshPlan();
  void refreshTags();
  void settingsStore.load();
  void refreshSystem();
});
</script>

<template>
  <div class="settings-page page-scroll">
    <div class="page-inner">
      <div class="settings-columns">
        <div class="settings-col">
          <section class="panel">
            <div class="panel-title">
              学习计划
              <span v-if="savedHint" class="saved-hint">{{ savedHint }}</span>
            </div>

            <button
              type="button"
              class="setting-row"
              @click="limitDialog = 'new'"
            >
              <span class="setting-label">每天新学（张/天）</span>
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
                {{ preset.label }} {{ preset.value }}
              </button>
            </div>
            <div v-if="plan.ready" class="plan-usage">{{ planUsage }}</div>

            <button
              type="button"
              class="setting-row"
              @click="limitDialog = 'review'"
            >
              <span class="setting-label">每日复习上限</span>
              <span class="setting-value">
                <span v-if="settings.reviewLimitAuto" class="setting-tag"
                  >自动</span
                >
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
              恢复自动（新学上限 × 10）
            </button>

            <div class="setting-block">
              <span class="setting-label">目标保留率</span>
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
                  {{ option.label }}
                </button>
              </div>
              <div class="hint">
                FSRS 调度参数：保留率越高，单卡间隔越短、复习越频繁。
              </div>
            </div>

            <div v-if="settingsError" class="setting-error">
              {{ settingsError }}
            </div>
          </section>

          <section class="panel">
            <div class="panel-title">数据</div>
            <div class="data-stats">
              <div class="data-stat">
                <span class="data-num">{{ formatCount(stats.task) }}</span>
                <span class="data-label">任务</span>
              </div>
              <div class="data-stat">
                <span class="data-num">{{ formatCount(stats.card) }}</span>
                <span class="data-label">卡片</span>
              </div>
              <div class="data-stat">
                <span class="data-num">{{ formatCount(stats.review) }}</span>
                <span class="data-label">复习记录</span>
              </div>
            </div>

            <div class="data-row">
              <span class="data-row-label">数据库占用</span>
              <span class="data-row-value">{{ sizeText }}</span>
            </div>
            <div class="data-row">
              <span class="data-row-label">上次备份</span>
              <span class="data-row-value">{{ lastBackupText }}</span>
            </div>

            <div v-if="dataError" class="setting-error">{{ dataError }}</div>

            <div class="panel-actions">
              <PixelButton
                size="sm"
                :disabled="busy !== ''"
                @click="exportBackup"
              >
                {{ busy === 'export' ? '导出中…' : '导出为文件' }}
              </PixelButton>
              <PixelButton
                size="sm"
                variant="ghost"
                :disabled="busy !== ''"
                @click="importBackup"
              >
                {{ busy === 'import' ? '导入中…' : '从文件导入' }}
              </PixelButton>
              <PixelButton
                size="sm"
                variant="danger"
                :disabled="busy !== ''"
                @click="clearAllData"
              >
                {{ busy === 'clear' ? '清空中…' : '清空全部数据' }}
              </PixelButton>
            </div>
            <div class="hint">清空不可恢复，建议先导出备份。</div>

            <div v-if="dataMessage" class="data-message">{{ dataMessage }}</div>
          </section>
        </div>

        <div class="settings-col">
          <section class="panel">
            <div class="panel-title">
              标签
              <span v-if="taskTags.length" class="title-count">{{
                taskTags.length
              }}</span>
            </div>
            <form class="tag-create" @submit.prevent="createTag">
              <input
                v-model="newTagName"
                class="tag-input"
                :maxlength="MAX_TASK_TAG_LENGTH"
                placeholder="新标签，最多 8 字"
                aria-label="新标签名称"
              />
              <button
                type="submit"
                class="tag-add"
                :disabled="tagBusy || !newTagName.trim()"
              >
                添加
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
                  :aria-label="`重命名标签 ${tag.name}`"
                  @blur="commitTagRename"
                  @keydown.enter.prevent="commitTagRename"
                  @keydown.esc.prevent="cancelTagEdit"
                />
                <button
                  v-else
                  type="button"
                  class="tag-name"
                  :title="`重命名 ${tag.name}`"
                  @click="startTagEdit(tag.name)"
                >
                  {{ tag.name }}
                </button>
                <span class="tag-usage" :title="`${tag.count} 个任务在用`">
                  {{ tag.count }}
                </span>
                <div
                  class="tag-colors"
                  role="group"
                  :aria-label="`${tag.name} 的颜色`"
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
                    :aria-label="`${TASK_TAG_COLOR_LABELS[color]}色`"
                    :aria-pressed="tag.color === color"
                    @click="pickTagColor(tag.name, color)"
                  />
                </div>
                <button
                  type="button"
                  class="tag-delete"
                  :aria-label="`删除标签 ${tag.name}`"
                  title="删除标签"
                  @click="removeTag(tag.name)"
                >
                  <PixelIcon name="trash" :size="14" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div v-else class="hint">
              还没有标签。可以先建一个空标签，之后再挂到任务上。
            </div>
            <button
              v-if="taskTags.length > TAG_PREVIEW"
              type="button"
              class="link-btn"
              @click="tagsExpanded = !tagsExpanded"
            >
              {{ tagsExpanded ? '收起' : `展开全部 ${taskTags.length} 个标签` }}
            </button>
            <div class="hint list-hint">
              改名成已有标签会自动合并；删除会从所有任务上移除。
            </div>
            <div v-if="tagError" class="setting-error">{{ tagError }}</div>
          </section>

          <section class="panel">
            <div class="panel-title">
              励志语句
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
                  :title="`编辑「${item.text}」`"
                  @click="openMottoEdit(item)"
                >
                  {{ item.text }}
                </button>
                <button
                  type="button"
                  class="motto-delete"
                  :aria-label="`删除励志语句 ${item.text}`"
                  title="删除语句"
                  @click="removeMotto(item)"
                >
                  <PixelIcon name="trash" :size="14" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div v-else class="hint">还没有励志语句。</div>
            <button
              v-if="mottoItems.length > MOTTO_PREVIEW"
              type="button"
              class="link-btn"
              @click="mottosExpanded = !mottosExpanded"
            >
              {{ mottosExpanded ? '收起' : `展开全部 ${mottoItems.length} 句` }}
            </button>
            <div class="panel-actions">
              <PixelButton size="sm" @click="openMottoCreate">
                添加语句
              </PixelButton>
              <button
                v-if="mottoCustomized"
                type="button"
                class="link-btn"
                @click="resetMottos"
              >
                恢复默认
              </button>
            </div>
            <div v-if="mottoError" class="setting-error">{{ mottoError }}</div>
          </section>
        </div>

        <div class="settings-col">
          <section class="panel">
            <div class="panel-title">任务</div>
            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="questView.quadrantEnabled"
              @click="questView.setQuadrantEnabled(!questView.quadrantEnabled)"
            >
              <span class="setting-label">启用四象限</span>
              <span
                class="setting-switch"
                :class="{ 'is-on': questView.quadrantEnabled }"
              >
                <span class="setting-switch-knob" />
              </span>
            </button>
            <div class="hint">
              开启后，任务编辑器可选重要 / 紧急象限；右键菜单可直接移动任务。
            </div>
          </section>

          <section class="panel">
            <div class="panel-title">外观</div>
            <div class="option-list">
              <button
                v-for="item in THEME_OPTIONS"
                :key="item.id"
                type="button"
                class="option-row"
                :class="{ 'is-active': theme.theme === item.id }"
                @click="theme.setTheme(item.id)"
              >
                <span class="option-label">{{ item.name }}</span>
                <span class="option-radio" />
              </button>
            </div>
          </section>

          <section class="panel">
            <div class="panel-title">系统</div>

            <button
              type="button"
              class="setting-row"
              role="switch"
              :aria-checked="autostartEnabled"
              :disabled="!desktopSupported || autostartBusy"
              @click="toggleAutostart"
            >
              <span class="setting-label">开机自启</span>
              <span
                class="setting-switch"
                :class="{ 'is-on': autostartEnabled }"
              >
                <span class="setting-switch-knob" />
              </span>
            </button>
            <div class="hint">
              自启时在后台打开并隐藏到托盘；关闭主窗口也会留在托盘。
            </div>

            <div class="system-line">
              <span>后台提醒</span>
              <span>每 20 秒检查一次，窗口隐藏也会通知</span>
            </div>

            <div class="shortcut-list">
              <div
                v-for="row in shortcutRows"
                :key="row.keys"
                class="shortcut-row"
              >
                <span>{{ row.label }}</span>
                <kbd>{{ row.keys }}</kbd>
              </div>
            </div>
            <div
              v-if="desktopSupported && shortcuts.length < shortcutRows.length"
              class="setting-error"
            >
              部分全局快捷键注册失败，可能被其他应用占用。
            </div>

            <div class="setting-block">
              <div class="system-line">
                <span>软件更新</span>
                <span>当前 v{{ systemVersion }}</span>
              </div>
              <div class="update-actions">
                <PixelButton
                  size="sm"
                  :disabled="updateBusy !== 'idle'"
                  @click="checkUpdate"
                >
                  {{
                    updateBusy === 'check'
                      ? '检查中…'
                      : updateBusy === 'install'
                        ? '安装中…'
                        : '检查更新'
                  }}
                </PixelButton>
                <PixelButton
                  v-if="updateInfo"
                  size="sm"
                  variant="ghost"
                  :disabled="updateBusy !== 'idle'"
                  @click="installAvailableUpdate"
                >
                  下载并安装 v{{ updateInfo.version }}
                </PixelButton>
                <PixelButton
                  size="sm"
                  variant="ghost"
                  @click="openUpdateEndpoint"
                >
                  更新源：{{ endpointLabel }}
                </PixelButton>
              </div>
              <div v-if="updateStatus" class="update-status">
                {{ updateStatus }}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>

    <PromptDialog
      :visible="updateEndpointDialog"
      title="更新源"
      :text-value="updateEndpointInput"
      placeholder="https://example.com/latest.json"
      confirm-text="保存"
      @close="updateEndpointDialog = false"
      @confirm-text="saveUpdateEndpoint"
    />

    <PromptDialog
      :visible="limitDialog !== ''"
      mode="number"
      :title="limitDialog === 'review' ? '每日复习上限' : '每日新增上限'"
      :number-value="limitDialogValue"
      :max="limitDialog === 'review' ? 1000 : 100"
      unit="卡/天"
      @close="limitDialog = ''"
      @confirm-number="saveLimit"
    />

    <PromptDialog
      :visible="mottoDialogVisible"
      :title="mottoEditId ? '编辑励志语句' : '添加励志语句'"
      :text-value="mottoDraft"
      placeholder="一句短句，最多 60 字"
      :maxlength="MAX_MOTTO_LENGTH"
      confirm-text="保存"
      @close="mottoDialogVisible = false"
      @confirm-text="saveMotto"
    />

    <LdToast v-if="toast" :text="toast.text" />
  </div>
</template>

<style scoped>
.settings-page {
  height: 100%;
}

.page-inner {
  max-width: 1180px;
}

.settings-columns {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  align-items: start;
}

.settings-col {
  display: grid;
  gap: 14px;
  align-content: start;
  min-width: 0;
}

.settings-columns .panel {
  min-width: 0;
  margin-top: 0;
}

/* 两列：学习 + 数据在左，应用设置在右，内容管理（标签 / 励志）横跨底部并排。 */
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

  /* 窄屏单列时，应用设置排在内容管理之前。 */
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
  margin-left: 8px;
  font-size: var(--ld-fs-micro);
  font-weight: 400;
  color: var(--ld-accent);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 10px 0;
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
  border-top: none;
}

.setting-block {
  padding: 10px 0;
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
  margin-top: 8px;
}

.preset-chip {
  min-height: 28px;
  padding: 0 10px;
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
  margin-top: 6px;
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
  margin-top: 8px;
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
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  background-color: var(--ld-surface);
  border-radius: 999px;
  transition: transform var(--ld-dur-move) var(--ld-ease-travel);
}

.setting-switch.is-on {
  background-color: var(--ld-accent);
}

.setting-switch.is-on .setting-switch-knob {
  transform: translateX(20px);
}

.panel-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.panel-actions .link-btn {
  margin-top: 0;
}

.panel-actions + .hint {
  margin-top: 8px;
}

.list-hint {
  margin-top: 6px;
}

.setting-row:disabled {
  cursor: default;
  opacity: 0.6;
}

.system-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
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
  gap: 12px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text);
}

.shortcut-row kbd {
  padding: 1px 6px;
  font-family: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border: 1px solid var(--ld-accent);
}

.update-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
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
  padding: 10px 0;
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
  padding: 8px 0;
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
  margin-top: 8px;
  font-size: var(--ld-fs-note);
  line-height: 1.5;
  color: var(--ld-success);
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
  padding: 5px 8px;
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
  padding: 0 12px;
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
</style>
