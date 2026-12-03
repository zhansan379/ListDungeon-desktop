import { ref } from 'vue';

/** 页面内短提示：同一时间只保留一条，自动消失。 */
export function useToast(durationMs = 1600) {
  const toast = ref<{ text: string } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function showToast(text: string): void {
    toast.value = { text };
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      toast.value = null;
    }, durationMs);
  }

  function clearToast(): void {
    if (timer) clearTimeout(timer);
    timer = undefined;
    toast.value = null;
  }

  return { toast, showToast, clearToast };
}
