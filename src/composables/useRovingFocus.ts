import { nextTick, ref } from 'vue';

export interface RovingFocusOptions {
  /** 可聚焦项数量 */
  count: () => number;
  /** 第 index 项的 CSS 选择器 */
  selector: (index: number) => string;
  /** 方向键到步长的映射，例如 { ArrowLeft: -1, ArrowRight: 1 } */
  deltas: Record<string, number>;
  /** 激活（Enter / 空格）时的动作 */
  onActivate: (index: number) => void;
  /** 跳过不可聚焦的位置（日历里的空单元格） */
  isValid?: (index: number) => boolean;
  /** 是否支持 Home / End 跳到首尾 */
  homeEnd?: boolean;
}

/**
 * 键盘 roving tabindex：同一组里只有一个可 Tab 进入，
 * 方向键在组内移动焦点。图表和日历共用这一套。
 */
export function useRovingFocus(options: RovingFocusOptions) {
  const focusIndex = ref(-1);

  function focusAt(index: number): void {
    focusIndex.value = index;
    void nextTick(() => {
      document.querySelector<HTMLElement>(options.selector(index))?.focus();
    });
  }

  function onKeydown(event: KeyboardEvent, index: number): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      options.onActivate(index);
      return;
    }

    if (options.homeEnd && (event.key === 'Home' || event.key === 'End')) {
      event.preventDefault();
      const count = options.count();
      if (count > 0) focusAt(event.key === 'Home' ? 0 : count - 1);
      return;
    }

    const delta = options.deltas[event.key];
    if (!delta) return;
    event.preventDefault();

    const count = options.count();
    let next = index + delta;
    while (
      next >= 0 &&
      next < count &&
      options.isValid &&
      !options.isValid(next)
    ) {
      next += delta;
    }
    if (next >= 0 && next < count) focusAt(next);
  }

  function tabIndexFor(index: number): 0 | -1 {
    return index === focusIndex.value ? 0 : -1;
  }

  return { focusIndex, focusAt, onKeydown, tabIndexFor };
}
