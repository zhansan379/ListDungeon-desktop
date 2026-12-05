import { useUiStore } from '@/stores/ui';
import { t } from '@/i18n';

export interface ConfirmOptions {
  title: string;
  content: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export function confirmModal(options: ConfirmOptions): Promise<boolean> {
  return useUiStore().confirm(options);
}

/** 只有一个确认按钮的提示弹窗。 */
export async function notifyModal(
  title: string,
  content: string,
): Promise<void> {
  await useUiStore().confirm({
    title,
    content,
    confirmText: t('platform.confirmKnown'),
    cancelText: '',
  });
}
