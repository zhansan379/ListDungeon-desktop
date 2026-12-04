import { storage } from './storage';

/** 四象限是可选功能；悬浮窗和切换器通过这个键同步主窗口的设置。 */
export const QUADRANT_ENABLED_KEY = 'listdungeon.quadrantEnabled';

/** 只在悬浮窗 / 切换器里隐藏象限筛选，不影响主窗口的四象限功能。 */
export const WIDGET_SHOW_QUADRANTS_KEY = 'listdungeon.widgetShowQuadrants';

export function readQuadrantEnabled(): boolean {
  return storage.get(QUADRANT_ENABLED_KEY) === '1';
}

export function readWidgetShowQuadrants(): boolean {
  return storage.get(WIDGET_SHOW_QUADRANTS_KEY) !== '0';
}
