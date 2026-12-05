import { isTauriRuntime } from './env';

const NOTE_CHANGED_EVENT = 'listdungeon-notes-changed';
const NOTE_PING_KEY = 'listdungeon.notesPing';

export type NoteSyncSource = 'main' | 'widget' | 'switcher';

let source: NoteSyncSource = 'main';

/** 每个窗口启动时声明自己的身份，广播时带上，避免自己刷新自己。 */
export function setNoteSyncSource(value: NoteSyncSource): void {
  source = value;
}

/** 主窗口与桌面便签窗是不同 WebView，保存后广播一次，让另一侧刷新列表。 */
export async function notifyNotesChanged(): Promise<void> {
  if (isTauriRuntime()) {
    try {
      const { emit } = await import('@tauri-apps/api/event');
      await emit(NOTE_CHANGED_EVENT, { source });
      return;
    } catch {
      // 事件失败时退回 localStorage
    }
  }
  try {
    globalThis.localStorage?.setItem(
      NOTE_PING_KEY,
      JSON.stringify({ source, at: Date.now() }),
    );
  } catch {
    // 忽略
  }
}

export async function listenNotesChanged(
  handler: (source: NoteSyncSource) => void,
): Promise<() => void> {
  if (isTauriRuntime()) {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      return await listen<{ source?: NoteSyncSource }>(
        NOTE_CHANGED_EVENT,
        (event) => {
          if (event.payload?.source) handler(event.payload.source);
        },
      );
    } catch {
      // 回退 storage
    }
  }
  if (typeof window === 'undefined') return () => {};
  const listener = (event: StorageEvent): void => {
    if (event.key !== NOTE_PING_KEY || !event.newValue) return;
    try {
      const payload = JSON.parse(event.newValue) as {
        source?: NoteSyncSource;
      };
      if (payload.source) handler(payload.source);
    } catch {
      // 忽略坏值
    }
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

const OPEN_NOTE_EVENT = 'listdungeon-open-note';

async function bringMainWindowFront(): Promise<void> {
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const main = await WebviewWindow.getByLabel('main');
  if (!main) throw new Error('MAIN_WINDOW_MISSING');
  await main.unminimize();
  await main.show();
  await main.setFocus();
}

/** 切换器里 Shift+Enter：把便签放到主窗口的便签页打开。 */
export async function openNoteInMainWindow(noteId: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(`/#/notes?note=${encodeURIComponent(noteId)}`, '_blank');
    return;
  }
  await bringMainWindowFront();
  const { emit } = await import('@tauri-apps/api/event');
  await emit(OPEN_NOTE_EVENT, { noteId });
}

export async function listenOpenNote(
  handler: (noteId: string) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<{ noteId?: string }>(OPEN_NOTE_EVENT, (event) => {
    const noteId = event.payload?.noteId;
    if (noteId) handler(noteId);
  });
}
