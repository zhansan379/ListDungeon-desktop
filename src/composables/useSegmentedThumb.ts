import { onBeforeUnmount, watch, type Ref } from 'vue';

/**
 * 给 .segmented 量出选中项的位置，写进容器的 --seg-x / --seg-w。
 * 选中底块由 .segmented::before 画出，切换时靠 CSS 过渡滑动；组件只负责落点。
 * 监听 is-active 的类变化与容器尺寸，v-if 后才挂载的分段控件也能接上。
 */
export function useSegmentedThumb(container: Ref<HTMLElement | null>): void {
  let mutationObserver: MutationObserver | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let frame = 0;

  function sync(): void {
    const el = container.value;
    const active = el?.querySelector<HTMLElement>('.segmented-item.is-active');
    if (!el || !active) return;
    // ::before 的 left: 0 贴着内边距边缘，所以先扣掉描边再算偏移。
    const border = Number.parseFloat(getComputedStyle(el).borderLeftWidth) || 0;
    const box = el.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    el.style.setProperty('--seg-x', `${rect.left - box.left - border}px`);
    el.style.setProperty('--seg-w', `${rect.width}px`);
  }

  function schedule(): void {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(sync);
  }

  function detach(): void {
    mutationObserver?.disconnect();
    resizeObserver?.disconnect();
    mutationObserver = null;
    resizeObserver = null;
    cancelAnimationFrame(frame);
  }

  function attach(el: HTMLElement | null): void {
    detach();
    if (!el) return;
    mutationObserver = new MutationObserver(schedule);
    mutationObserver.observe(el, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(el);
    // 首次落点直接写死，不播放入场动画。
    sync();
  }

  watch(container, attach, { flush: 'post', immediate: true });

  if (typeof window !== 'undefined')
    window.addEventListener('resize', schedule);

  onBeforeUnmount(() => {
    detach();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', schedule);
    }
  });
}
