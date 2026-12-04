import { isTauriRuntime } from './env';

/**
 * 桌面专注组件的远程操作：
 * 悬浮窗/Rust 全局快捷键发命令，主窗口的 focus store 执行；
 * 状态落库后主窗口广播变更，悬浮窗立即重新读取，不用等轮询。
 */
export type FocusCommand = 'start' | 'toggle' | 'finish' | 'break';

const FOCUS_COMMAND_EVENT = 'listdungeon-focus-command';
const FOCUS_CHANGED_EVENT = 'listdungeon-focus-changed';

function isFocusCommand(value: unknown): value is FocusCommand {
  return (
    value === 'start' ||
    value === 'toggle' ||
    value === 'finish' ||
    value === 'break'
  );
}

export async function sendFocusCommand(
  command: FocusCommand,
  minutes?: number,
): Promise<void> {
  if (!isTauriRuntime()) return;
  const { emit } = await import('@tauri-apps/api/event');
  await emit(FOCUS_COMMAND_EVENT, { command, minutes });
}

export async function listenFocusCommand(
  handler: (command: FocusCommand, minutes?: number) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<{ command?: string; minutes?: number }>(
    FOCUS_COMMAND_EVENT,
    (event) => {
      const command = event.payload?.command;
      if (!isFocusCommand(command)) return;
      const minutes = event.payload?.minutes;
      handler(
        command,
        typeof minutes === 'number' && Number.isFinite(minutes)
          ? minutes
          : undefined,
      );
    },
  );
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
