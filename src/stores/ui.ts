import { defineStore } from 'pinia';
import { ref } from 'vue';
import { t } from '@/i18n';

export interface ConfirmRequest {
  title: string;
  content: string;
  confirmText: string;
  cancelText: string;
  danger: boolean;
  resolve: (value: boolean) => void;
}

/** 全局确认弹窗：页面与 store 都能 await。 */
export const useUiStore = defineStore('ui', () => {
  const confirmRequest = ref<ConfirmRequest | null>(null);

  function confirm(options: {
    title: string;
    content: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
  }): Promise<boolean> {
    if (confirmRequest.value) {
      confirmRequest.value.resolve(false);
      confirmRequest.value = null;
    }
    return new Promise<boolean>((resolve) => {
      confirmRequest.value = {
        title: options.title,
        content: options.content,
        confirmText: options.confirmText ?? t('common.confirm'),
        cancelText: options.cancelText ?? t('common.cancel'),
        danger: options.danger ?? false,
        resolve,
      };
    });
  }

  function settle(value: boolean): void {
    const request = confirmRequest.value;
    confirmRequest.value = null;
    request?.resolve(value);
  }

  return { confirmRequest, confirm, settle };
});
