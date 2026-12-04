import { ref } from 'vue';
import { getDatabase } from '@/platform/db';
import { autoTaskTagColor, type TaskTagColor } from '@/domain/taskMeta';
import { listTaskTags, type TaskTagView } from '@/data/services/tagService';

/**
 * 标签定义在各窗口内共享一份缓存：
 * 任务行、详情、悬浮窗分类栏都直接读这里，标签管理改完调用 reloadTaskTags。
 */
const definitions = ref<TaskTagView[]>([]);
const ready = ref(false);
let pending: Promise<void> | null = null;

export function reloadTaskTags(): Promise<void> {
  if (pending) return pending;
  pending = (async () => {
    try {
      const database = await getDatabase();
      definitions.value = await listTaskTags(database);
    } catch {
      // 数据库不可用时退回按名称自动配色，不影响任务展示。
    } finally {
      ready.value = true;
      pending = null;
    }
  })();
  return pending;
}

export function colorOfTag(name: string): TaskTagColor {
  const match = definitions.value.find((item) => item.name === name);
  return match?.color ?? autoTaskTagColor(name);
}

export function useTaskTags() {
  if (!ready.value && !pending) void reloadTaskTags();
  return { tags: definitions, ready, colorOf: colorOfTag };
}
