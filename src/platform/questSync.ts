import { isTauriRuntime } from './env';

/**
 * 主窗口与桌面待办悬浮窗之间的任务变更广播。
 * 两个窗口各自只响应对方发来的事件，避免自己刷新自己形成循环。
 */
type QuestEventSource = 'main' | 'widget' | 'switcher' | 'settings';

const QUEST_CHANGED_EVENT = 'listdungeon-quests-changed';

export async function notifyQuestsChanged(
  source: QuestEventSource,
): Promise<void> {
  if (!isTauriRuntime()) return;
  const { emit } = await import('@tauri-apps/api/event');
  await emit(QUEST_CHANGED_EVENT, { source });
}

export async function listenQuestsChanged(
  self: QuestEventSource,
  handler: () => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<{ source?: QuestEventSource }>(QUEST_CHANGED_EVENT, (event) => {
    if (event.payload?.source === self) return;
    handler();
  });
}

const OPEN_TASK_EVENT = 'listdungeon-open-task';

async function bringMainWindowFront(): Promise<void> {
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const main = await WebviewWindow.getByLabel('main');
  if (!main) throw new Error('MAIN_WINDOW_MISSING');
  await main.unminimize();
  await main.show();
  await main.setFocus();
}

/** 悬浮窗里「打开页面」：把主窗口带到前台，并让主窗跳到对应任务详情。 */
export async function openTaskInMainWindow(taskId: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(`/#/quests?task=${encodeURIComponent(taskId)}`, '_blank');
    return;
  }
  await bringMainWindowFront();
  const { emit } = await import('@tauri-apps/api/event');
  await emit(OPEN_TASK_EVENT, { taskId });
}

export async function listenOpenTask(
  handler: (taskId: string) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<{ taskId?: string }>(OPEN_TASK_EVENT, (event) => {
    const taskId = event.payload?.taskId;
    if (taskId) handler(taskId);
  });
}

const OPEN_FOCUS_EVENT = 'listdungeon-open-focus';

/** 悬浮窗里「打开专注页」：把主窗口带到前台并切到 /focus。 */
export async function openFocusPageInMainWindow(): Promise<void> {
  if (!isTauriRuntime()) {
    window.open('/#/focus', '_blank');
    return;
  }
  await bringMainWindowFront();
  const { emit } = await import('@tauri-apps/api/event');
  await emit(OPEN_FOCUS_EVENT);
}

export async function listenOpenFocus(
  handler: () => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen(OPEN_FOCUS_EVENT, () => handler());
}
