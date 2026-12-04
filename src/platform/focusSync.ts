import { isTauriRuntime } from './env';

/**
 * 桌面专注组件的远程操作：
 * 悬浮窗/Rust 全局快捷键发命令，主窗口的 focus store 执行；
 * 状态落库后主窗口广播变更，悬浮窗立即重新读取，不用等轮询。
 */
export type FocusCommand =
  'start' | 'toggle' | 'finish' | 'break' | 'switch' | 'complete';

export interface FocusCommandPayload {
  command: FocusCommand;
  minutes?: number;
  taskId?: string | null;
  taskTitle?: string;
  tags?: string[];
}

export type FocusCommandOptions = Omit<FocusCommandPayload, 'command'>;

const FOCUS_COMMAND_EVENT = 'listdungeon-focus-command';
const FOCUS_CHANGED_EVENT = 'listdungeon-focus-changed';

function isFocusCommand(value: unknown): value is FocusCommand {
  return (
    value === 'start' ||
    value === 'toggle' ||
    value === 'finish' ||
    value === 'break' ||
    value === 'switch' ||
    value === 'complete'
  );
}

export async function sendFocusCommand(
  command: FocusCommand,
  options: FocusCommandOptions = {},
): Promise<void> {
  if (!isTauriRuntime()) return;
  const { emit } = await import('@tauri-apps/api/event');
  await emit(FOCUS_COMMAND_EVENT, { command, ...options });
}

export async function listenFocusCommand(
  handler: (payload: FocusCommandPayload) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<FocusCommandPayload>(FOCUS_COMMAND_EVENT, (event) => {
    const payload = event.payload;
    if (!payload || !isFocusCommand(payload.command)) return;
    handler({
      command: payload.command,
      minutes:
        typeof payload.minutes === 'number' && Number.isFinite(payload.minutes)
          ? payload.minutes
          : undefined,
      taskId:
        typeof payload.taskId === 'string' || payload.taskId === null
          ? payload.taskId
          : undefined,
      taskTitle:
        typeof payload.taskTitle === 'string' ? payload.taskTitle : undefined,
      tags: Array.isArray(payload.tags)
        ? payload.tags.filter((tag): tag is string => typeof tag === 'string')
        : undefined,
    });
  });
}

export async function notifyFocusChanged(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { emit } = await import('@tauri-apps/api/event');
  await emit(FOCUS_CHANGED_EVENT);
}

export async function listenFocusChanged(
  handler: () => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen(FOCUS_CHANGED_EVENT, () => handler());
}
