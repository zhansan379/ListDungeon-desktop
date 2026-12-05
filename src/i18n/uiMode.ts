import { computed, ref } from 'vue';
import { textFor, type UiText } from '@/domain/uiText';
import { appLocale } from '@/i18n';

const ADVENTURE_KEY = 'listdungeon.adventureMode';

function readAdventureMode(): boolean {
  try {
    return globalThis.localStorage?.getItem(ADVENTURE_KEY) === '1';
  } catch {
    return false;
  }
}

/** 冒险模式偏好：默认关闭，未配置时使用普通待办文案。 */
const adventure = ref(readAdventureMode());

// 主窗口切换模式时，已打开的悬浮窗/切换器同步刷新。
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== ADVENTURE_KEY) return;
    adventure.value = event.newValue === '1';
  });
}

export function isAdventureMode(): boolean {
  return adventure.value;
}

export function setAdventureMode(value: boolean): void {
  if (adventure.value === value) return;
  adventure.value = value;
  try {
    globalThis.localStorage?.setItem(ADVENTURE_KEY, value ? '1' : '0');
  } catch {
    // 存储失败不影响本次会话
  }
}

export function currentUiText(): UiText {
  return textFor(adventure.value ? 'adventure' : 'plain', appLocale.value);
}

export function useUiMode() {
  const labels = computed<UiText>(() =>
    textFor(adventure.value ? 'adventure' : 'plain', appLocale.value),
  );

  return {
    isAdventure: computed(() => adventure.value),
    showXp: computed(() => labels.value.xpEnabled),
    labels,
    setAdventure: setAdventureMode,
  };
}
