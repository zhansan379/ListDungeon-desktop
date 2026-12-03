import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue';

/**
 * 对话框焦点管理：打开时记住来源元素并把焦点移入，关闭时还回去；
 * Escape 关闭，Tab / Shift+Tab 在对话框内部循环。
 *
 * 只负责键盘可达性，不改变弹窗的视觉与业务。Esc 用捕获阶段监听，
 * 保证「先关最上层弹窗」而不是同时触发页面上的 Esc 快捷键。
 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function useDialogFocus(
  isOpen: Ref<boolean>,
  container: Ref<HTMLElement | null>,
  onClose: () => void,
): void {
  let restoreTo: HTMLElement | null = null;

  function focusableItems(): HTMLElement[] {
    const root = container.value;
    if (!root) return [];
    return Array.from(
      root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    ).filter((el) => el.offsetParent !== null);
  }

  async function focusInitial(): Promise<void> {
    await nextTick();
    const root = container.value;
    if (!root) return;
    const preferred =
      root.querySelector<HTMLElement>('[data-autofocus]') ??
      root.querySelector<HTMLElement>(
        'input:not([type="hidden"]), textarea, select',
      ) ??
      focusableItems()[0] ??
      root;
    preferred.focus();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
      return;
    }

    if (event.key !== 'Tab') return;
    const items = focusableItems();
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const current = document.activeElement as HTMLElement | null;
    const inside = current !== null && container.value?.contains(current);

    if (event.shiftKey && (!inside || current === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || current === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  watch(isOpen, async (open) => {
    if (open) {
      restoreTo =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      document.addEventListener('keydown', onKeydown, true);
      await focusInitial();
      return;
    }

    document.removeEventListener('keydown', onKeydown, true);
    const target = restoreTo;
    restoreTo = null;
    if (target && document.contains(target)) target.focus();
  });

  onBeforeUnmount(() => {
    document.removeEventListener('keydown', onKeydown, true);
  });
}
