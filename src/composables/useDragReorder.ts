import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

export interface DragReorderOptions {
  /** 列表滚动容器，行的共同父级 */
  root: () => HTMLElement | null;
  /** 行选择器，DOM 顺序必须与 ids() 一致 */
  rowSelector: string;
  /** 当前可见的有序 id 列表 */
  ids: () => string[];
  /** 拖拽结束后提交新顺序 */
  commit: (
    orderedIds: string[],
    movedId: string,
    point: { x: number; y: number },
  ) => void | Promise<void>;
  ignoreSelector?: string;
  /** 限制虚拟顺序的落点范围（例如卡片只在所属章节内排序） */
  bounds?: (id: string) => { min: number; max: number } | null;
  /** 松手时回调，即使顺序没有变化也会触发（用于跨章节投放） */
  onDrop?: (
    orderedIds: string[] | null,
    movedId: string,
    point: { x: number; y: number },
  ) => void | Promise<void>;
  /**
   * 虚拟排序：不改动 DOM 顺序，只给所有行加 transform 移向目标槽位。
   * 适合 WebView2 下对 DOM 重排敏感的嵌套列表。
   */
  virtual?: boolean;
  /** 虚拟模式下是否移动其他行；false 时只移动被拖行（章节这类高密度列表用） */
  shiftOthers?: boolean;
  /** 松手时先把整个列表补间到目标槽位，再落库（章节等高密度列表用） */
  releaseAnimation?: boolean;
  /** 用独立浮层跟随指针，原行隐藏（避免移动列表里的文字层） */
  ghost?: boolean;
  /** 行间距，测不到下一行时兜底用 */
  gap?: number;
  /**
   * 按住多久才允许开始拖拽，0 表示移动超过 slopPx 立即开始。
   * 桌面端默认 0；需要移动端那种长按防误触时可设 280。
   */
  holdMs?: number;
  /** 开始拖拽前的允许抖动 */
  slopPx?: number;
}

interface RowRect {
  top: number;
  height: number;
}

interface PointerCandidate {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  element: HTMLElement | null;
}

/** 邻行让位补间时长 */
const OFFSET_MS = 190;
/** 松手落位时长 */
const SETTLE_MS = 170;
/** 拖到列表上下边缘时的自动滚动步长 */
const AUTO_SCROLL_STEP = 12;
/** 触发自动滚动的边缘宽度 */
const AUTO_SCROLL_EDGE = 48;

/**
 * 列表拖拽排序（桌面 Pointer Events 版）。
 *
 * 交互语义对齐移动端：拖动中实时换位、拖动行跟手、邻行 FLIP 让位、
 * 松手落位，并保持临时顺序到写库完成，避免先回跳再刷新。
 */
export function useDragReorder(options: DragReorderOptions) {
  const draggingId = ref('');
  const order = ref<string[] | null>(null);
  const shiftY = ref(0);
  const armed = ref(false);
  const settling = ref(false);
  const releaseActive = ref(false);
  const offsetTweening = ref(false);
  const rowOffsets = ref<Record<string, number>>({});

  const dragging = computed(() => draggingId.value !== '');

  let layout = new Map<string, RowRect>();
  let pitchOf = new Map<string, number>();
  let initialCumTops = new Map<string, number>();
  let listTop = 0;
  let gap = options.gap ?? 0;
  let grabOffset = 0;
  let initialOrder: string[] = [];
  let lastDragAt = 0;
  let commitToken = 0;

  let flipFrom: Record<string, number> = {};
  let flipStartedAt = 0;
  let flipTimer: ReturnType<typeof setTimeout> | undefined;
  let flipEndTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  let candidate: PointerCandidate | null = null;
  let dragPointerId = 0;
  let dragElement: HTMLElement | null = null;
  /** 虚拟模式下被拖的行元素，直接写 transform，避免每次 pointermove 触发整表重渲染 */
  let dragRowElement: HTMLElement | null = null;
  let ghostElement: HTMLElement | null = null;
  let ghostStartY = 0;
  let ghostOriginTop = 0;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let scrollFrame = 0;
  let lastScrollTop = 0;
  let scrollRoot: HTMLElement | null = null;

  function clearFlipTimers(): void {
    if (flipTimer) {
      clearTimeout(flipTimer);
      flipTimer = undefined;
    }
    if (flipEndTimer) {
      clearTimeout(flipEndTimer);
      flipEndTimer = undefined;
    }
  }

  function cancelHold(): void {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = undefined;
    }
  }

  function easeOutCubic(t: number): number {
    return 1 - Math.pow(1 - t, 3);
  }

  /** list 里排在 index 之前的行共占多少间距 */
  function cumulativeTopOf(list: string[], index: number): number {
    let top = 0;
    for (let i = 0; i < index; i += 1) {
      const rowId = list[i];
      if (rowId) top += pitchOf.get(rowId) ?? 0;
    }
    return top;
  }

  function slotTopOf(targetId: string, list: string[]): number {
    const rect = layout.get(targetId);
    if (!rect) return listTop;
    const index = list.indexOf(targetId);
    if (index < 0) return rect.top;
    return (
      rect.top +
      cumulativeTopOf(list, index) -
      (initialCumTops.get(targetId) ?? 0)
    );
  }

  function topOf(targetId: string): number {
    return slotTopOf(targetId, order.value ?? []);
  }

  function currentOffset(targetId: string, now: number): number {
    if (!offsetTweening.value) return rowOffsets.value[targetId] ?? 0;
    const progress = Math.min(1, (now - flipStartedAt) / OFFSET_MS);
    return (flipFrom[targetId] ?? 0) * (1 - easeOutCubic(progress));
  }

  /** 邻行让位：先留在旧位置，下一帧再挂过渡滑到新位置。 */
  function animateNeighbors(prevOrder: string[], nextOrder: string[]): void {
    const now = Date.now();
    const offsets: Record<string, number> = {};
    for (const rowId of nextOrder) {
      if (rowId === draggingId.value) continue;
      const delta =
        currentOffset(rowId, now) +
        slotTopOf(rowId, prevOrder) -
        slotTopOf(rowId, nextOrder);
      if (Math.abs(delta) >= 0.5) offsets[rowId] = Math.round(delta);
    }

    clearFlipTimers();
    offsetTweening.value = false;
    flipFrom = offsets;
    rowOffsets.value = offsets;

    if (!Object.keys(offsets).length) return;

    flipTimer = setTimeout(() => {
      flipTimer = undefined;
      flipStartedAt = Date.now();
      offsetTweening.value = true;
      rowOffsets.value = {};
      flipEndTimer = setTimeout(() => {
        flipEndTimer = undefined;
        offsetTweening.value = false;
        flipFrom = {};
      }, OFFSET_MS + 24);
    }, 16);
  }

  function rowElements(): HTMLElement[] {
    const root = options.root();
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>(options.rowSelector));
  }

  function measureRows(): RowRect[] | null {
    const elements = rowElements();
    if (!elements.length) return null;
    return elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, height: rect.height };
    });
  }

  function attachScroll(): void {
    scrollRoot = options.root();
    if (!scrollRoot) return;
    lastScrollTop = scrollRoot.scrollTop;
    scrollRoot.addEventListener('scroll', onScroll, { passive: true });
  }

  function detachScroll(): void {
    if (!scrollRoot) return;
    scrollRoot.removeEventListener('scroll', onScroll);
    scrollRoot = null;
  }

  function onScroll(): void {
    if (!scrollRoot || !draggingId.value) return;
    const delta = scrollRoot.scrollTop - lastScrollTop;
    if (!delta) return;
    lastScrollTop = scrollRoot.scrollTop;
    // 内容滚动了，初始测量值跟着平移；拖动行要反向补偿才能留在指针下。
    layout.forEach((rect) => {
      rect.top -= delta;
    });
    listTop -= delta;
    if (!options.virtual) shiftY.value += delta;
    move(lastPointerY);
  }

  function startAutoScroll(): void {
    stopAutoScroll();
    const step = (): void => {
      if (!draggingId.value) return;
      scrollFrame = requestAnimationFrame(step);
      const root = scrollRoot;
      if (!root) return;
      const rect = root.getBoundingClientRect();
      if (lastPointerX < rect.left - 24 || lastPointerX > rect.right + 24) {
        return;
      }
      let delta = 0;
      if (lastPointerY < rect.top + AUTO_SCROLL_EDGE) {
        delta = -AUTO_SCROLL_STEP;
      } else if (lastPointerY > rect.bottom - AUTO_SCROLL_EDGE) {
        delta = AUTO_SCROLL_STEP;
      }
      if (delta !== 0) root.scrollBy(0, delta);
    };
    scrollFrame = requestAnimationFrame(step);
  }

  function stopAutoScroll(): void {
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
  }

  function releaseCapture(): void {
    if (dragElement && dragPointerId) {
      try {
        if (dragElement.hasPointerCapture?.(dragPointerId)) {
          dragElement.releasePointerCapture(dragPointerId);
        }
      } catch {
        // 指针已被浏览器释放时忽略。
      }
    }
    dragElement = null;
    dragPointerId = 0;
  }

  function resetOffsets(): void {
    clearFlipTimers();
    rowOffsets.value = {};
    offsetTweening.value = false;
    flipFrom = {};
  }

  function clearDirectTransform(): void {
    if (dragRowElement) {
      dragRowElement.style.transform = '';
      dragRowElement.style.visibility = '';
      dragRowElement = null;
    }
    if (ghostElement) {
      ghostElement.remove();
      ghostElement = null;
    }
  }

  watch(order, (value) => {
    if (!value) clearDirectTransform();
  });

  function cleanupDrag(): void {
    armed.value = false;
    draggingId.value = '';
    shiftY.value = 0;
    clearDirectTransform();
    settling.value = false;
    document.body.classList.remove('is-reordering');
    detachScroll();
    stopAutoScroll();
    resetOffsets();
    releaseCapture();
  }

  function begin(pending: PointerCandidate): boolean {
    const ids = options.ids();
    if (ids.length < 1 || !ids.includes(pending.id)) {
      candidate = null;
      return false;
    }
    const rects = measureRows();
    if (!rects || rects.length !== ids.length) {
      candidate = null;
      return false;
    }

    const nextLayout = new Map<string, RowRect>();
    ids.forEach((rowId, index) => {
      const rect = rects[index];
      if (rect) nextLayout.set(rowId, rect);
    });

    const own = nextLayout.get(pending.id);
    if (!own) {
      candidate = null;
      return false;
    }

    layout = nextLayout;
    gap = options.gap ?? 0;
    listTop = rects[0]?.top ?? own.top;
    initialOrder = ids.slice();
    commitToken += 1;

    // 相邻两行测量 top 的差就是这一行的槽位间距，自动带上外边距。
    pitchOf = new Map();
    let marginSum = 0;
    let marginCount = 0;
    ids.forEach((rowId, index) => {
      const rect = nextLayout.get(rowId);
      const nextRect = nextLayout.get(ids[index + 1] ?? '');
      if (!rect || !nextRect) return;
      const pitch = nextRect.top - rect.top;
      pitchOf.set(rowId, pitch);
      marginSum += pitch - rect.height;
      marginCount += 1;
    });
    const marginGuess =
      marginCount > 0 ? Math.max(0, marginSum / marginCount) : 0;
    ids.forEach((rowId) => {
      const rect = nextLayout.get(rowId);
      if (!rect || pitchOf.has(rowId)) return;
      pitchOf.set(rowId, rect.height + Math.max(marginGuess, gap));
    });
    initialCumTops = new Map();
    let initialAcc = 0;
    ids.forEach((rowId) => {
      initialCumTops.set(rowId, initialAcc);
      initialAcc += pitchOf.get(rowId) ?? 0;
    });

    clearFlipTimers();
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = undefined;
    }
    rowOffsets.value = {};
    offsetTweening.value = false;
    settling.value = false;
    order.value = ids.slice();
    grabOffset = pending.startY - own.top;
    draggingId.value = pending.id;
    dragPointerId = pending.pointerId;
    dragElement = pending.element;
    dragRowElement =
      (pending.element?.closest?.(options.rowSelector) as HTMLElement | null) ??
      pending.element;
    ghostStartY = pending.startY;
    if (options.ghost && dragRowElement) {
      const rect = dragRowElement.getBoundingClientRect();
      const clone = dragRowElement.cloneNode(true) as HTMLElement;
      clone.classList.add('is-dragging');
      clone.style.position = 'fixed';
      clone.style.left = `${rect.left}px`;
      clone.style.top = `${rect.top}px`;
      clone.style.width = `${rect.width}px`;
      clone.style.height = `${rect.height}px`;
      clone.style.margin = '0';
      clone.style.zIndex = '500';
      clone.style.pointerEvents = 'none';
      clone.style.transform = 'translate3d(0, 0, 0)';
      clone.style.transition = 'none';
      const host =
        (options.root()?.closest('.ld-page') as HTMLElement | null) ??
        document.body;
      host.appendChild(clone);
      ghostElement = clone;
      ghostOriginTop = rect.top;
      dragRowElement.style.visibility = 'hidden';
    }
    shiftY.value = 0;
    armed.value = true;
    candidate = null;
    document.body.classList.add('is-reordering');
    try {
      dragElement?.setPointerCapture?.(pending.pointerId);
    } catch {
      // 合成事件或元素已卸载时拿不到指针捕获，不影响拖动本身。
    }
    attachScroll();
    startAutoScroll();
    return true;
  }

  function move(clientY: number): void {
    const list = order.value;
    if (!draggingId.value || !list) return;

    const dragId = draggingId.value;
    const ownHeight = layout.get(dragId)?.height ?? 0;
    const desiredCenter = clientY - grabOffset + ownHeight / 2;

    let target = 0;
    for (const rowId of list) {
      if (rowId === dragId) continue;
      const rect = layout.get(rowId);
      if (!rect) continue;
      if (desiredCenter > topOf(rowId) + rect.height / 2) target += 1;
    }

    const range = options.bounds?.(dragId);
    if (range) {
      target = Math.max(range.min, Math.min(range.max, target));
    }

    const from = list.indexOf(dragId);
    if (target !== from && target >= 0 && target < list.length) {
      const next = list.slice();
      next.splice(from, 1);
      next.splice(target, 0, dragId);
      order.value = next;
      if (!options.virtual) animateNeighbors(list, next);
    }

    if (options.virtual) {
      const top = layout.get(dragId)?.top ?? 0;
      if (ghostElement) {
        ghostElement.style.transform = `translate3d(0, ${Math.round(
          clientY - ghostStartY,
        )}px, 0)`;
      } else if (dragRowElement) {
        dragRowElement.style.transform = `translate3d(0, ${Math.round(
          clientY - grabOffset - top,
        )}px, 0)`;
      }
    } else {
      shiftY.value = clientY - grabOffset - topOf(dragId);
    }
  }

  function finishSettle(): void {
    releaseActive.value = false;
    settling.value = false;
    draggingId.value = '';
    shiftY.value = 0;
    resetOffsets();
  }

  function end(): void {
    if (settling.value) return;
    const finalOrder = order.value;
    const movedId = draggingId.value;
    const dropPoint = { x: lastPointerX, y: lastPointerY };
    const didDrag = Boolean(draggingId.value);
    if (didDrag) lastDragAt = Date.now();
    armed.value = false;
    detachScroll();
    stopAutoScroll();
    document.body.classList.remove('is-reordering');

    if (!didDrag || !finalOrder) {
      order.value = null;
      cleanupDrag();
      return;
    }

    const dropResult = options.onDrop?.(finalOrder, movedId, dropPoint);
    const dropPromise = Promise.resolve(dropResult);
    const hasDropTask = dropResult !== undefined;

    const token = ++commitToken;
    const changed =
      finalOrder.length !== initialOrder.length ||
      finalOrder.some((id, index) => id !== initialOrder[index]);

    // 松手：拖动行先落回槽位，顺序保持到写库完成再交回数据源。
    settling.value = true;
    if (!options.virtual) shiftY.value = 0;

    // 虚拟模式下写库完成前保持拖动行位置，避免落库期间先移动再跳回。
    const waitForCommit = options.virtual && (changed || hasDropTask);

    if (!waitForCommit) {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = undefined;
        settling.value = false;
        draggingId.value = '';
        shiftY.value = 0;
        resetOffsets();
        if (!changed && !hasDropTask) order.value = null;
      }, SETTLE_MS);
    }

    const runCommit = (): void => {
      void Promise.resolve()
        .then(() => options.commit(finalOrder, movedId, dropPoint))
        .then(() => dropPromise)
        .catch(() => undefined)
        .finally(() => {
          if (token !== commitToken) return;
          order.value = null;
          if (options.virtual) finishSettle();
        });
    };

    if (!changed) {
      if (hasDropTask) {
        void dropPromise
          .catch(() => undefined)
          .finally(() => {
            if (token !== commitToken) return;
            order.value = null;
            if (options.virtual) finishSettle();
          });
      }
      releaseCapture();
      return;
    }

    // 章节等高密度列表：松手后先把整列补间到目标槽位，再落库；
    // 这样真实 DOM 重排发生时，视觉位置已经就位，不会整列闪一下。
    if (options.virtual && options.releaseAnimation) {
      releaseActive.value = true;
      const targetTop = slotTopOf(movedId, finalOrder);
      const baseTop = layout.get(movedId)?.top ?? targetTop;
      if (ghostElement) {
        ghostElement.style.transition = `transform ${SETTLE_MS}ms var(--ld-ease-arrive), box-shadow ${SETTLE_MS}ms var(--ld-ease-feedback)`;
        ghostElement.style.transform = `translate3d(0, ${Math.round(
          targetTop - ghostOriginTop,
        )}px, 0)`;
      } else if (dragRowElement) {
        dragRowElement.style.transition = `transform ${SETTLE_MS}ms var(--ld-ease-arrive), box-shadow ${SETTLE_MS}ms var(--ld-ease-feedback)`;
        dragRowElement.style.transform = `translate3d(0, ${Math.round(
          targetTop - baseTop,
        )}px, 0)`;
      }
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = undefined;
        runCommit();
      }, SETTLE_MS + 20);
      releaseCapture();
      return;
    }

    runCommit();
    releaseCapture();
  }

  function cancelDrag(): void {
    commitToken += 1;
    candidate = null;
    cancelHold();
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = undefined;
    }
    order.value = null;
    cleanupDrag();
  }

  function suppressClick(): boolean {
    return draggingId.value !== '' || Date.now() - lastDragAt < 500;
  }

  function rowStyle(id: string): Record<string, string> {
    if (options.virtual) {
      const list = order.value;
      if (!list) return {};
      if (id === draggingId.value) {
        // transform 由 move() 直接写到元素上，避免每次 pointermove 触发整表重渲染。
        return {
          transition:
            settling.value || releaseActive.value
              ? `transform ${SETTLE_MS}ms var(--ld-ease-arrive), box-shadow ${SETTLE_MS}ms var(--ld-ease-feedback)`
              : 'box-shadow 160ms var(--ld-ease-feedback)',
        };
      }
      const base = layout.get(id)?.top;
      if (base === undefined) return {};
      if (options.shiftOthers === false && !releaseActive.value) return {};
      const delta = slotTopOf(id, list) - base;
      if (Math.abs(delta) < 0.5) return {};
      return {
        transform: `translate3d(0, ${Math.round(delta)}px, 0)`,
        transition: `transform ${OFFSET_MS}ms var(--ld-ease-travel)`,
      };
    }

    if (id === draggingId.value) {
      return {
        transform: `translate3d(0, ${Math.round(shiftY.value)}px, 0)`,
        transition: settling.value
          ? `transform ${SETTLE_MS}ms var(--ld-ease-arrive), box-shadow ${SETTLE_MS}ms var(--ld-ease-feedback)`
          : 'box-shadow 160ms var(--ld-ease-feedback)',
      };
    }
    if (!offsetTweening.value && rowOffsets.value[id] === undefined) return {};
    return {
      transform: `translate3d(0, ${Math.round(rowOffsets.value[id] ?? 0)}px, 0)`,
      transition: offsetTweening.value
        ? `transform ${OFFSET_MS}ms var(--ld-ease-travel)`
        : 'none',
    };
  }

  function onPointerDown(id: string, event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) return;
    if (draggingId.value || order.value) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        options.ignoreSelector ?? '.check, button, a, input, textarea',
      )
    )
      return;

    const ids = options.ids();
    if (ids.length < 1 || !ids.includes(id)) return;

    cancelHold();
    candidate = {
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      element: event.currentTarget as HTMLElement | null,
    };
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;

    if ((options.holdMs ?? 0) > 0) {
      holdTimer = setTimeout(() => {
        holdTimer = undefined;
        const pending = candidate;
        if (pending) begin(pending);
      }, options.holdMs);
    }
  }

  function onPointerMove(event: PointerEvent): void {
    if (draggingId.value) {
      if (event.pointerId !== dragPointerId) return;
      event.preventDefault();
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      move(event.clientY);
      return;
    }

    const pending = candidate;
    if (!pending || event.pointerId !== pending.pointerId) return;

    const distance = Math.hypot(
      event.clientX - pending.startX,
      event.clientY - pending.startY,
    );
    const slop = options.slopPx ?? 5;

    if ((options.holdMs ?? 0) > 0) {
      // 长按还没到时间就移动：当作普通点击/滚动，不启动排序。
      if (distance > slop * 2) {
        cancelHold();
        candidate = null;
      }
      return;
    }

    if (distance < slop) return;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    if (!begin(pending)) return;
    event.preventDefault();
    move(event.clientY);
  }

  function onPointerUp(event: PointerEvent): void {
    if (draggingId.value) {
      if (event.pointerId === dragPointerId) end();
      return;
    }
    if (candidate && event.pointerId === candidate.pointerId) {
      cancelHold();
      candidate = null;
    }
  }

  function onPointerCancel(event: PointerEvent): void {
    if (draggingId.value && event.pointerId === dragPointerId) {
      cancelDrag();
      return;
    }
    if (candidate && event.pointerId === candidate.pointerId) {
      cancelHold();
      candidate = null;
    }
  }

  onMounted(() => {
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  });

  onUnmounted(() => {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    cancelDrag();
  });

  return {
    draggingId,
    dragging,
    armed,
    order,
    rowStyle,
    suppressClick,
    onPointerDown,
  };
}
