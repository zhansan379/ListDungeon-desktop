import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { storage } from '@/platform/storage';

export interface PaneResizeOptions {
  /** 两栏共同的父容器，用来算可用宽度；可以传 ref，也可以传 getter */
  container: Ref<HTMLElement | null> | (() => HTMLElement | null);
  /** 宽度偏好写入的存储键 */
  storageKey: string;
  /** 首次使用时的宽度；给函数可以跟随窗口比例 */
  defaultWidth: number | (() => number);
  minWidth: number;
  maxWidth: number;
  /** 另一侧至少保留的宽度，窗口变窄时优先压缩当前面板 */
  reservedWidth: number;
  /** 方向键步长，Shift 时三倍 */
  step?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 可拖动分界线的面板宽度。
 *
 * 指针拖动实时改宽度，松手写 localStorage；窗口变窄时按 reservedWidth
 * 自动收回但不覆盖用户偏好。键盘用方向键 / Home / End 调，双击复位。
 */
export function usePaneResize(options: PaneResizeOptions) {
  const { minWidth } = options;
  const step = options.step ?? 16;

  function preferredWidth(): number {
    return typeof options.defaultWidth === 'function'
      ? options.defaultWidth()
      : options.defaultWidth;
  }

  /** 用户偏好宽度；实际渲染会再按窗口可用宽度收窄 */
  const preferred = ref(
    Math.round(
      clamp(
        storage.getNumber(options.storageKey, preferredWidth()),
        minWidth,
        options.maxWidth,
      ),
    ),
  );
  const maxWidth = ref(options.maxWidth);
  const width = computed(() => Math.min(preferred.value, maxWidth.value));
  const resizing = ref(false);
  const container = computed(() =>
    typeof options.container === 'function'
      ? options.container()
      : options.container.value,
  );

  let startX = 0;
  let startWidth = 0;
  let pointerId = -1;
  let observer: ResizeObserver | null = null;

  function limitFor(available: number): number {
    return Math.round(
      clamp(available - options.reservedWidth, minWidth, options.maxWidth),
    );
  }

  function fit(value: number): number {
    return Math.round(clamp(value, minWidth, maxWidth.value));
  }

  function setWidth(value: number, persist = true): void {
    const next = fit(value);
    // 与当前渲染宽度相同就什么都不做，避免窗口变窄时把偏好改成临时上限。
    if (next === width.value) return;
    preferred.value = next;
    if (persist) storage.set(options.storageKey, next);
  }

  function setMaxWidth(available: number): void {
    maxWidth.value = limitFor(available);
    // 窗口变窄只收窄渲染宽度，用户偏好保留，窗口放大后自动恢复。
  }

  function attach(el: HTMLElement | null): void {
    observer?.disconnect();
    observer = null;
    if (!el) return;
    observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (typeof width === 'number') setMaxWidth(width);
    });
    observer.observe(el);
    setMaxWidth(el.getBoundingClientRect().width);
  }

  watch(container, attach, { flush: 'post', immediate: true });

  function finishDrag(target: EventTarget | null, persist: boolean): void {
    if (!resizing.value) return;
    resizing.value = false;
    if (
      target instanceof HTMLElement &&
      pointerId >= 0 &&
      target.hasPointerCapture(pointerId)
    ) {
      target.releasePointerCapture(pointerId);
    }
    pointerId = -1;
    document.body.classList.remove('is-resizing-pane');
    if (persist) storage.set(options.storageKey, preferred.value);
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    pointerId = event.pointerId;
    startX = event.clientX;
    startWidth = width.value;
    resizing.value = true;
    (event.currentTarget as HTMLElement).setPointerCapture(pointerId);
    document.body.classList.add('is-resizing-pane');
  }

  function onPointerMove(event: PointerEvent): void {
    if (!resizing.value || event.pointerId !== pointerId) return;
    // 分界线向左拖 = 右栏变宽
    setWidth(startWidth + (startX - event.clientX), false);
  }

  function onPointerUp(event: PointerEvent): void {
    if (!resizing.value || event.pointerId !== pointerId) return;
    finishDrag(event.currentTarget, width.value !== startWidth);
  }

  function onPointerCancel(event: PointerEvent): void {
    if (!resizing.value || event.pointerId !== pointerId) return;
    finishDrag(event.currentTarget, true);
  }

  function onLostPointerCapture(): void {
    // 系统中途夺走指针也算拖拽结束，把当前宽度留下。
    finishDrag(null, true);
  }

  function onKeydown(event: KeyboardEvent): void {
    const delta =
      event.key === 'ArrowLeft' ? step : event.key === 'ArrowRight' ? -step : 0;
    if (event.key === 'Home') {
      event.preventDefault();
      setWidth(minWidth);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setWidth(maxWidth.value);
      return;
    }
    if (!delta) return;
    event.preventDefault();
    setWidth(width.value + delta * (event.shiftKey ? 3 : 1));
  }

  /** 双击复位：清掉偏好，回到默认宽度（窗口比例重新生效） */
  function reset(): void {
    storage.remove(options.storageKey);
    preferred.value = fit(preferredWidth());
  }

  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
    document.body.classList.remove('is-resizing-pane');
  });

  return {
    width,
    maxWidth,
    minWidth,
    resizing,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    onKeydown,
    reset,
  };
}
