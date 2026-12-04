import { computed, onMounted, onUnmounted, ref } from 'vue';
import {
  QUADRANT_ENABLED_KEY,
  WIDGET_SHOW_QUADRANTS_KEY,
  readQuadrantEnabled,
  readWidgetShowQuadrants,
} from '@/platform/quadrantPref';

/**
 * 独立窗口（悬浮窗 / 切换器）里跟随主窗口的四象限开关。
 * visible 还叠加上 Windows 组件自己的显示开关，主窗口不受影响。
 */
export function useQuadrantEnabled() {
  const enabled = ref(readQuadrantEnabled());
  const showInWidgets = ref(readWidgetShowQuadrants());
  const visible = computed(() => enabled.value && showInWidgets.value);

  function onStorage(event: StorageEvent): void {
    if (event.key === QUADRANT_ENABLED_KEY) {
      enabled.value = event.newValue === '1';
      return;
    }
    if (event.key === WIDGET_SHOW_QUADRANTS_KEY) {
      showInWidgets.value = event.newValue !== '0';
    }
  }

  onMounted(() => {
    enabled.value = readQuadrantEnabled();
    showInWidgets.value = readWidgetShowQuadrants();
    window.addEventListener('storage', onStorage);
  });

  onUnmounted(() => {
    window.removeEventListener('storage', onStorage);
  });

  return { enabled, showInWidgets, visible };
}
