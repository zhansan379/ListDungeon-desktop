import { isTauriRuntime } from './env';
import { storage } from './storage';

/**
 * 桌面待办悬浮窗的窗口控制。
 * 浏览器预览没有原生窗口，用独立 popup 代替。
 */
export type FloatingWidgetMode = 'tasks' | 'focus';
export type FloatingWidgetOpenResult = 'shown' | 'hidden' | 'unsupported';

export const FLOATING_WIDGET_MODE_KEY = 'listdungeon.widgetMode';
export const FLOATING_WIDGET_WIDTH = 360;
export const FLOATING_WIDGET_HEIGHT = 560;
const WIDGET_MODE_EVENT = 'listdungeon-widget-mode';

/** 专注页按内容高度收缩窗口；任务列表保持固定高度。 */
export async function resizeFloatingWidget(height: number): Promise<void> {
  const target = Math.max(140, Math.round(height));
  if (!isTauriRuntime()) {
    // 只有从主页面 window.open 出来的预览弹窗才允许改尺寸，普通标签页不动。
    if (window.opener) {
      try {
        window.resizeTo(FLOATING_WIDGET_WIDTH, target);
      } catch {
        // 浏览器拒绝改尺寸时保持原样。
      }
    }
    return;
  }
  const { currentMonitor, getCurrentWindow } =
    await import('@tauri-apps/api/window');
  const { LogicalSize, PhysicalPosition } = await import('@tauri-apps/api/dpi');
  const win = getCurrentWindow();
  const [position, monitor] = await Promise.all([
    win.outerPosition(),
    currentMonitor(),
  ]);
  // capabilities 必须包含 core:window:allow-set-size：缺权限时这里静默失败，
  // 窗口保持任务列表高度，透明区域会继续拦截下方点击。
  await win.setSize(new LogicalSize(FLOATING_WIDGET_WIDTH, target));
  if (!monitor) return;
  const bottom = monitor.workArea.position.y + monitor.workArea.size.height;
  const physicalHeight = Math.round(target * monitor.scaleFactor);
  if (position.y + physicalHeight <= bottom) return;
  const y = Math.max(monitor.workArea.position.y, bottom - physicalHeight);
  await win.setPosition(new PhysicalPosition(position.x, y));
}

/**
 * 按模式打开/切换悬浮窗：
 * - 隐藏时直接显示；
 * - 可见但模式不同→切换模式并前置；
 * - 可见且模式相同→再次点击收起。
 */
export async function openFloatingWidget(
  mode: FloatingWidgetMode,
): Promise<FloatingWidgetOpenResult> {
  if (!isTauriRuntime()) {
    storage.set(FLOATING_WIDGET_MODE_KEY, mode);
    window.open(
      '/widget.html',
      'listdungeon-widget',
      'popup=yes,width=380,height=600',
    );
    return 'shown';
  }

  const previous: FloatingWidgetMode =
    storage.get(FLOATING_WIDGET_MODE_KEY) === 'focus' ? 'focus' : 'tasks';
  storage.set(FLOATING_WIDGET_MODE_KEY, mode);
  const { emit } = await import('@tauri-apps/api/event');
  await emit(WIDGET_MODE_EVENT, { mode });

  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const widget = await WebviewWindow.getByLabel('quest-widget');
  if (!widget) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('toggle_quest_widget');
    return 'shown';
  }

  if ((await widget.isVisible()) && previous === mode) {
    await widget.hide();
    return 'hidden';
  }
  await widget.show();
  await widget.setFocus();
  return 'shown';
}

/**
 * 确保悬浮窗打开并停在指定模式。
 * 与 openFloatingWidget 的「再按一次收起」不同：已经可见时只切模式并前置，
 * 用于开始专注后自动弹出桌面专注组件这类单向操作。
 */
export async function showFloatingWidget(
  mode: FloatingWidgetMode,
): Promise<void> {
  if (!isTauriRuntime()) {
    storage.set(FLOATING_WIDGET_MODE_KEY, mode);
    window.open(
      '/widget.html',
      'listdungeon-widget',
      'popup=yes,width=380,height=600',
    );
    return;
  }

  storage.set(FLOATING_WIDGET_MODE_KEY, mode);
  const { emit } = await import('@tauri-apps/api/event');
  await emit(WIDGET_MODE_EVENT, { mode });

  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const widget = await WebviewWindow.getByLabel('quest-widget');
  if (!widget) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('toggle_quest_widget');
    return;
  }

  await widget.show();
  await widget.setFocus();
}

export async function listenFloatingWidgetMode(
  handler: (mode: FloatingWidgetMode) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<{ mode?: FloatingWidgetMode }>(WIDGET_MODE_EVENT, (event) => {
    const mode = event.payload?.mode;
    if (mode === 'focus' || mode === 'tasks') handler(mode);
  });
}

/** 悬浮窗自己收起，不销毁窗口，下次打开保留状态。 */
export async function hideFloatingWidget(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().hide();
}

export async function readFloatingWidgetPinned(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow().isAlwaysOnTop();
}

export async function setFloatingWidgetPinned(pinned: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setAlwaysOnTop(pinned);
}

const POSITION_KEY = 'listdungeon.widgetPosition';

interface SavedPosition {
  x: number;
  y: number;
}

/** 恢复用户拖动过的位置；首次打开由 Rust 侧停靠在右上角。 */
export async function restoreFloatingWidgetPosition(): Promise<void> {
  if (!isTauriRuntime()) return;
  const saved = storage.getJson<SavedPosition | null>(POSITION_KEY, null);
  const x = saved?.x;
  const y = saved?.y;
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    typeof y !== 'number' ||
    !Number.isFinite(y)
  ) {
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const { PhysicalPosition } = await import('@tauri-apps/api/dpi');
  await getCurrentWindow().setPosition(new PhysicalPosition(x, y));
}

/** 拖动结束后把位置写进本地存储，窗口状态插件不接管这个窗口。 */
export async function trackFloatingWidgetPosition(): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unlisten = await getCurrentWindow().onMoved(({ payload }) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      storage.setJson(POSITION_KEY, { x: payload.x, y: payload.y });
      timer = null;
    }, 260);
  });
  return () => {
    if (timer) clearTimeout(timer);
    unlisten();
  };
}
