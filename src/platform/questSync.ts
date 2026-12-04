import { isTauriRuntime } from './env';

/**
 * 主窗口与桌面待办悬浮窗之间的任务变更广播。
 * 两个窗口各自只响应对方发来的事件，避免自己刷新自己形成循环。
 */
type QuestEventSource = 'main' | 'widget' | 'switcher';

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

const START_FOCUS_EVENT = 'listdungeon-start-focus';

export interface FocusStartRequest {
  taskId: string;
  taskTitle: string;
  tags: string[];
  minutes: number;
}

/** 悬浮窗里「开始专注」：用默认时长直接开一轮，不再逐次弹时长选择。 */
export async function startFocusInMainWindow(
  request: FocusStartRequest,
): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(
      `/#/quests?task=${encodeURIComponent(request.taskId)}`,
      '_blank',
    );
    return;
  }
  await bringMainWindowFront();
  const { emit } = await import('@tauri-apps/api/event');
  await emit(START_FOCUS_EVENT, request);
}

export async function listenStartFocus(
  handler: (request: FocusStartRequest) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<FocusStartRequest>(START_FOCUS_EVENT, (event) => {
    const payload = event.payload;
    if (!payload?.taskId || !payload.taskTitle || payload.minutes <= 0) return;
    handler({
      ...payload,
      tags: Array.isArray(payload.tags) ? payload.tags : [],
    });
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
