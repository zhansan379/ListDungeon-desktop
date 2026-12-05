import { ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { storage } from '@/platform/storage';
import {
  clearCustomAsset,
  pickAndStoreAsset,
  readCustomAsset,
  readCustomAssetMeta,
  type CustomAssetData,
  type CustomAssetKind,
} from '@/platform/customAssets';
import { refreshMusicSources } from '@/platform/focusAudio';

export type FocusMusicKind = 'work' | 'break';

const OPACITY_KEY = 'listdungeon.backgroundOpacity';
const DEFAULT_OPACITY = 55;
const MUSIC_KIND: Record<FocusMusicKind, CustomAssetKind> = {
  work: 'focusWork',
  break: 'focusBreak',
};

function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OPACITY;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export const usePersonalizationStore = defineStore('personalization', () => {
  const background = shallowRef<CustomAssetData | null>(null);
  const backgroundOpacity = ref(
    clampOpacity(storage.getNumber(OPACITY_KEY, DEFAULT_OPACITY)),
  );
  const workMusicName = ref(readCustomAssetMeta('focusWork')?.name ?? '');
  const breakMusicName = ref(readCustomAssetMeta('focusBreak')?.name ?? '');

  let initialized = false;
  let initPromise: Promise<void> | null = null;
  /** 初始化是异步的；用户先一步选了新资源时不要被旧值覆盖。 */
  let revision = 0;

  async function doInit(): Promise<void> {
    const startRevision = revision;
    const [stored, workMeta, breakMeta] = await Promise.all([
      readCustomAsset('background'),
      Promise.resolve(readCustomAssetMeta('focusWork')),
      Promise.resolve(readCustomAssetMeta('focusBreak')),
    ]);
    if (startRevision === revision) {
      background.value = stored;
      workMusicName.value = workMeta?.name ?? '';
      breakMusicName.value = breakMeta?.name ?? '';
    }
    initialized = true;
  }

  function init(): Promise<void> {
    if (initialized) return Promise.resolve();
    if (!initPromise) {
      initPromise = doInit().finally(() => {
        initPromise = null;
      });
    }
    return initPromise;
  }

  async function chooseBackground(): Promise<boolean> {
    const asset = await pickAndStoreAsset('background');
    if (!asset) return false;
    revision += 1;
    background.value = asset;
    return true;
  }

  async function clearBackground(): Promise<void> {
    await clearCustomAsset('background');
    revision += 1;
    background.value = null;
  }

  function setBackgroundOpacity(value: number): void {
    const next = clampOpacity(value);
    backgroundOpacity.value = next;
    storage.set(OPACITY_KEY, next);
  }

  function musicNameRef(kind: FocusMusicKind) {
    return kind === 'work' ? workMusicName : breakMusicName;
  }

  async function chooseFocusMusic(kind: FocusMusicKind): Promise<boolean> {
    const asset = await pickAndStoreAsset(MUSIC_KIND[kind]);
    if (!asset) return false;
    revision += 1;
    musicNameRef(kind).value = asset.name;
    await refreshMusicSources().catch(() => {});
    return true;
  }

  async function clearFocusMusic(kind: FocusMusicKind): Promise<void> {
    await clearCustomAsset(MUSIC_KIND[kind]);
    revision += 1;
    musicNameRef(kind).value = '';
    await refreshMusicSources().catch(() => {});
  }

  return {
    background,
    backgroundOpacity,
    workMusicName,
    breakMusicName,
    init,
    chooseBackground,
    clearBackground,
    setBackgroundOpacity,
    chooseFocusMusic,
    clearFocusMusic,
  };
});
