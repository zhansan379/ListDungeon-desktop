import { isTauriRuntime } from './env';
import { storage } from './storage';

const NOTE_WIDGET_NOTE_PREFIX = 'listdungeon.noteWidgetNote.';
const NOTE_WIDGET_PINNED_PREFIX = 'listdungeon.noteWidgetPinned.';
const NOTE_WIDGET_NEW_PREFIX = 'listdungeon.noteWidgetNew.';

let currentLabel: Promise<string> | null = null;

/** 每个便签窗有自己的 label，用来隔离当前便签和置顶偏好。 */
function makeWidgetLabel(): string {
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `note-widget-${stamp}-${random}`;
}

export function noteWidgetLabel(): string {
  return makeWidgetLabel();
}

/** Tauri 用窗口 label；浏览器预览用 popup 的 window.name。 */
export function currentNoteWidgetLabel(): Promise<string> {
  if (currentLabel) return currentLabel;
  currentLabel = (async () => {
    if (isTauriRuntime()) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      return getCurrentWindow().label;
    }
    if (typeof window === 'undefined') return makeWidgetLabel();
    if (!window.name) window.name = makeWidgetLabel();
    return window.name;
  })();
  return currentLabel;
}

function noteKey(label: string): string {
  return `${NOTE_WIDGET_NOTE_PREFIX}${label}`;
}

function pinnedKey(label: string): string {
  return `${NOTE_WIDGET_PINNED_PREFIX}${label}`;
}

function newKey(label: string): string {
  return `${NOTE_WIDGET_NEW_PREFIX}${label}`;
}

export function readNoteWidgetInitialNote(label: string): string | null {
  return storage.get(noteKey(label)) || null;
}

export function writeNoteWidgetInitialNote(
  label: string,
  noteId: string | null,
): void {
  if (noteId) storage.set(noteKey(label), noteId);
  else storage.remove(noteKey(label));
}

export function isNoteWidgetNew(label: string): boolean {
  return storage.get(newKey(label)) === '1';
}

export function clearNoteWidgetNew(label: string): void {
  storage.remove(newKey(label));
}

/** 桌面便签默认置顶；每个窗口单独记住自己的选择。 */
export function readNoteWidgetPinned(label: string): boolean {
  return storage.get(pinnedKey(label)) !== '0';
}

export async function applyNoteWidgetPinned(
  label: string,
  pinned: boolean,
): Promise<void> {
  storage.set(pinnedKey(label), pinned ? '1' : '0');
  if (!isTauriRuntime()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setAlwaysOnTop(pinned);
  } catch {
    // 窗口未就绪时忽略，下次打开会重新应用。
  }
}

/**
 * 打开一个新的桌面便签窗。
 * 每次调用都会生成独立 label，因此可以同时打开多个窗口；
 * 初始便签和“新建”意图在创建窗口前写入 localStorage，窗口挂载时按 label 读取。
 */
export async function openNoteWidget(
  options: {
    kind?: 'open' | 'new';
    noteId?: string;
  } = {},
): Promise<void> {
  const label = makeWidgetLabel();
  const kind = options.kind ?? 'open';
  writeNoteWidgetInitialNote(label, options.noteId ?? null);
  if (kind === 'new') storage.set(newKey(label), '1');

  if (!isTauriRuntime()) {
    window.open('/note.html', label, 'popup=yes,width=480,height=680');
    return;
  }

  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_note_widget', { label });
}
