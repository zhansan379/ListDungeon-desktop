import { isTauri, sendSystemNotification } from './notification';
import { t } from '@/i18n';

/** 专注相关通知：桌面端用系统通知兜底；计时本身仍由 store 驱动。 */
const scheduled = new Map<string, { at: number; cancel: () => void }>();

interface ScheduleInput {
  id: string;
  at: number;
  title: string;
  body: string;
}

function cancelScheduled(id: string): void {
  const entry = scheduled.get(id);
  if (!entry) return;
  entry.cancel();
  scheduled.delete(id);
}

function schedule({ id, at, title, body }: ScheduleInput): void {
  cancelScheduled(id);
  const delay = at - Date.now();
  if (delay <= 0 || delay > 2_147_483_647) return;
  const handle = setTimeout(() => {
    scheduled.delete(id);
    void notify(title, body);
  }, delay);
  scheduled.set(id, { at, cancel: () => clearTimeout(handle) });
}

async function notify(title: string, body: string): Promise<void> {
  if (isTauri()) {
    try {
      const { isPermissionGranted, requestPermission } =
        await import('@tauri-apps/plugin-notification');
      if (!(await isPermissionGranted())) await requestPermission();
    } catch {
      // 权限接口失败时继续尝试发送
    }
  }
  await sendSystemNotification(title, body);
}

/** 倒计时到点，可以休息；不会结束当前专注，继续进入心流。 */
export function scheduleRestReminder(
  timerId: string,
  at: number,
  title: string,
): void {
  schedule({
    id: `focus-rest-${timerId}`,
    at,
    title: t('focus.notify.canRest'),
    body: t('focus.notify.restBody', { title: title.slice(0, 40) }),
  });
}

export function cancelRestReminder(timerId: string): void {
  cancelScheduled(`focus-rest-${timerId}`);
}

/** 休息倒计时结束。 */
export function scheduleBreakEnd(
  timerId: string,
  at: number,
  title: string,
): void {
  schedule({
    id: `focus-break-${timerId}`,
    at,
    title: t('focus.notify.restEnded'),
    body: t('focus.notify.restEndedBody', { title: title.slice(0, 40) }),
  });
}

export function cancelBreakEnd(timerId: string): void {
  cancelScheduled(`focus-break-${timerId}`);
}

/** 兼容旧调用。 */
export function scheduleFocusEnd(
  timerId: string,
  at: number,
  title: string,
): void {
  scheduleRestReminder(timerId, at, title);
}

export function cancelFocusEnd(timerId: string): void {
  cancelRestReminder(timerId);
}

/**
 * 桌面端没有 Android 常驻计时通知；界面里的专注页本身就是计时器。
 * 保留同名接口，避免共享 store 分叉。
 */
export function showFocusLive(_options: {
  title: string;
  body: string;
  mode: 'countdown' | 'stopwatch';
  timestamp: number;
  taskId: string | null;
}): void {}

export function showFocusPaused(_options: {
  title: string;
  body: string;
  taskId: string | null;
}): void {}

export function cancelFocusLive(): void {}
