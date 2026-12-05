import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { isTauri, sendSystemNotification } from './notification';
import { storage } from './storage';
import { t } from '@/i18n';
import { currentUiText } from '@/i18n/uiMode';

export interface ReminderTask {
  id: string;
  title: string;
  remind_at: number;
}

export interface ReminderSyncResult {
  scheduled: number;
  supported: boolean;
}

const NOTIFIED_KEY = 'listdungeon.notifiedReminders';
const SOUND_KEY = 'listdungeon.reminderSound';
const NATIVE_EVENT = 'listdungeon-reminder-fired';
const POLL_MS = 30_000;

/** 提醒时是否播放提示音；默认开启。 */
export function isReminderSoundEnabled(): boolean {
  return storage.getJson<boolean>(SOUND_KEY, true);
}

async function applyReminderSound(enabled: boolean): Promise<void> {
  if (!isTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_reminder_sound', { sound: enabled });
  } catch (error) {
    console.warn('[ListDungeon] 同步提醒声音设置失败', error);
  }
}

export async function setReminderSound(enabled: boolean): Promise<void> {
  storage.setJson(SOUND_KEY, enabled);
  await applyReminderSound(enabled);
}

let timer: ReturnType<typeof setInterval> | null = null;
let targets: ReminderTask[] = [];
let permissionAsked = false;
let nativeListening = false;

type ReminderListener = (task: ReminderTask) => void;
const listeners = new Set<ReminderListener>();

export function onReminderClick(listener: ReminderListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readNotified(): Record<string, number> {
  return storage.getJson<Record<string, number>>(NOTIFIED_KEY, {});
}

function writeNotified(map: Record<string, number>): void {
  const entries = Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 200);
  storage.setJson(NOTIFIED_KEY, Object.fromEntries(entries));
}

async function ensurePermission(): Promise<boolean> {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied' || permissionAsked) return false;
  permissionAsked = true;
  try {
    return (await Notification.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

async function showBrowserReminder(task: ReminderTask): Promise<void> {
  const granted = await ensurePermission();
  if (granted) {
    await sendSystemNotification(currentUiText().reminderTitle, task.title, {
      sound: isReminderSoundEnabled(),
      persistent: true,
    });
  }
  for (const listener of listeners) listener(task);
}

async function browserTick(): Promise<void> {
  const now = Date.now();
  const notified = readNotified();
  let changed = false;

  for (const task of targets) {
    if (task.remind_at > now) continue;
    if (now - task.remind_at > 10 * 60_000) continue;
    const key = `${task.id}:${task.remind_at}`;
    if (notified[key]) continue;
    notified[key] = now;
    changed = true;
    await showBrowserReminder(task);
  }

  if (changed) writeNotified(notified);
}

function startPolling(): void {
  if (timer !== null) return;
  timer = setInterval(() => {
    void browserTick();
  }, POLL_MS);
  void browserTick();
}

async function listenNativeReminders(): Promise<void> {
  if (nativeListening || !isTauri()) return;
  nativeListening = true;
  try {
    const { listen } = await import('@tauri-apps/api/event');
    await listen<{
      taskId?: string;
      title?: string;
      remindAt?: number;
    }>(NATIVE_EVENT, (event) => {
      const payload = event.payload;
      if (!payload?.taskId) return;
      const task: ReminderTask = {
        id: payload.taskId,
        title: payload.title ?? '',
        remind_at: payload.remindAt ?? Date.now(),
      };
      for (const listener of listeners) listener(task);
    });
  } catch {
    nativeListening = false;
  }
}

/**
 * 同步待提醒任务。
 * Tauri 下由 Rust 后台线程检查并弹出系统通知；这里只读一次数量，
 * 浏览器预览仍使用页面内轮询作为降级方案。
 */
export async function syncReminders(
  db: AppDatabase,
): Promise<ReminderSyncResult> {
  try {
    const rows = await db.read((tx) =>
      tx.all<ReminderTask>(
        `SELECT id, title, remind_at
         FROM task
         WHERE deleted_at IS NULL AND status = 'open' AND remind_at IS NOT NULL
         ORDER BY remind_at ASC
         LIMIT 100`,
      ),
    );
    targets = rows.filter(
      (row) => typeof row.remind_at === 'number' && row.remind_at > 0,
    );
    if (!isTauri()) startPolling();
    return { scheduled: targets.length, supported: true };
  } catch (error) {
    console.warn('[ListDungeon] 提醒同步失败', error);
    return { scheduled: 0, supported: false };
  }
}

export function initReminderChannel(): void {
  if (isTauri()) {
    void applyReminderSound(isReminderSoundEnabled());
    void listenNativeReminders();
    return;
  }
  void ensurePermission();
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', () => {
      void browserTick();
    });
  }
}

export function probeNativeReminder(): boolean {
  return isTauri();
}

export function reminderSupportText(): string {
  return isTauri()
    ? t('platform.reminderBackendRust')
    : t('platform.reminderBackendBrowser');
}

export interface TestReminderResult {
  ok: boolean;
  message: string;
}

export async function scheduleTestReminder(): Promise<TestReminderResult> {
  if (!isTauri()) {
    const granted = await ensurePermission();
    if (!granted)
      return { ok: false, message: t('platform.reminderPermissionDenied') };
  }
  const sent = await sendSystemNotification(
    t('platform.notificationTestTitle'),
    t('platform.notificationTestBody'),
    { sound: isReminderSoundEnabled(), persistent: true },
  );
  return sent
    ? { ok: true, message: t('platform.reminderTestSent') }
    : { ok: false, message: t('platform.reminderTestFailed') };
}

export function handleReminderClick(payload: unknown): void {
  const taskId =
    payload && typeof payload === 'object'
      ? (payload as { taskId?: string }).taskId
      : undefined;
  if (!taskId) return;
  for (const listener of listeners) {
    listener({ id: taskId, title: '', remind_at: Date.now() });
  }
}
