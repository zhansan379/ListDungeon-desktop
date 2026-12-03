import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { isTauri, sendSystemNotification } from './notification';
import { storage } from './storage';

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
const POLL_MS = 30_000;

let timer: ReturnType<typeof setInterval> | null = null;
let targets: ReminderTask[] = [];
let permissionAsked = false;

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
  if (isTauri()) {
    try {
      const { isPermissionGranted, requestPermission } =
        await import('@tauri-apps/plugin-notification');
      if (await isPermissionGranted()) return true;
      if (permissionAsked) return false;
      permissionAsked = true;
      return (await requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }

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

async function showReminder(task: ReminderTask): Promise<void> {
  const granted = await ensurePermission();
  if (granted) {
    await sendSystemNotification('冒险任务提醒', task.title);
  }
  // 无论系统通知是否可用，都同步触发应用内事件，避免静默丢失。
  for (const listener of listeners) listener(task);
}

async function tick(): Promise<void> {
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
    await showReminder(task);
  }

  if (changed) writeNotified(notified);
}

function startPolling(): void {
  if (timer !== null) return;
  timer = setInterval(() => {
    void tick();
  }, POLL_MS);
  void tick();
}

/**
 * 同步待提醒任务。
 * 桌面 MVP：前端 30s 轮询 + 系统通知；窗口恢复时立刻补发一次。
 * 提醒可靠性不依赖精确定时器（托盘后 WebView 会降频）。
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
    startPolling();
    return { scheduled: targets.length, supported: true };
  } catch (error) {
    console.warn('[ListDungeon] 提醒同步失败', error);
    return { scheduled: 0, supported: false };
  }
}

export function initReminderChannel(): void {
  void ensurePermission();
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', () => {
      void tick();
    });
  }
}

export function probeNativeReminder(): boolean {
  return isTauri();
}

export function reminderSupportText(): string {
  return isTauri() ? '系统通知 · 应用内轮询' : '浏览器通知 · 仅页面打开时生效';
}

export interface TestReminderResult {
  ok: boolean;
  message: string;
}

export async function scheduleTestReminder(): Promise<TestReminderResult> {
  const granted = await ensurePermission();
  if (!granted) return { ok: false, message: '通知权限未开启' };
  const sent = await sendSystemNotification('测试提醒', '提醒通道正常。');
  return sent
    ? { ok: true, message: '已发送测试通知' }
    : { ok: false, message: '系统通知发送失败' };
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
