/** 专注页背景：与移动端一致，按 timer id 稳定映射到同一张图。 */
export const FOCUS_SCENES = [
  '/static/focus/whale-castle.jpg',
  '/static/focus/sword-hill.jpg',
  '/static/focus/witch-tree.jpg',
  '/static/focus/cloud-wolf.jpg',
  '/static/focus/cliff-harbor.jpg',
  '/static/focus/church-hill.jpg',
  '/static/focus/eagle-castle.jpg',
] as const;

export function focusSceneFor(seed: string): string {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const value = hash >>> 0;
  return FOCUS_SCENES[value % FOCUS_SCENES.length] ?? FOCUS_SCENES[0];
}
