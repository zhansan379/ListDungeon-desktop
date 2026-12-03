import type { ThemeId } from '@/stores/theme';
import { storage } from './storage';

const SCENERY: Record<ThemeId, string[]> = {
  paper: [
    '/static/scenery/pixel-castle.png',
    '/static/scenery/pixel-knight.png',
    '/static/scenery/pixel-dungeon.png',
  ],
  adaptly: [
    '/static/scenery/fantasy-castle.jpg',
    '/static/scenery/fantasy-knight.jpg',
    '/static/scenery/fantasy-dungeon.jpg',
  ],
};

export const SCENERY_STORAGE_KEY = 'listdungeon.scenery';

/** 每次启动只随机一次。 */
export function resetSceneryForLaunch(): void {
  storage.remove(SCENERY_STORAGE_KEY);
}

export function sceneryForSession(theme: ThemeId = 'paper'): string {
  const list = SCENERY[theme] ?? SCENERY.paper;
  const fallback = list[0] as string;
  const stored = storage.getNumber(SCENERY_STORAGE_KEY, -1);
  if (stored >= 0 && stored < list.length) return list[stored] ?? fallback;

  const index = Math.floor(Math.random() * list.length);
  storage.set(SCENERY_STORAGE_KEY, index);
  return list[index] ?? fallback;
}
