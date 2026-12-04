<script setup lang="ts">
import type { TaskListItem } from '@/data/services/taskService';

defineProps<{
  menu: { task: TaskListItem; x: number; y: number } | null;
  focusMinutes: number;
  /** 已有专注在跑时，「开始专注」改成切换任务或回到专注视图。 */
  focusTaskId: string | null;
  focusPhase: 'work' | 'break' | null;
}>();

const emit = defineEmits<{
  close: [];
  complete: [task: TaskListItem];
  focusTask: [task: TaskListItem];
  openTask: [task: TaskListItem];
  openColor: [task: TaskListItem];
  delete: [task: TaskListItem];
}>();
</script>

<template>
  <div
    v-if="menu"
    class="widget-menu"
    role="menu"
    :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
    @click.stop
    @contextmenu.prevent
    @mouseleave="emit('close')"
  >
    <button
      type="button"
      class="widget-menu-item"
      role="menuitem"
      @click="emit('complete', menu.task)"
    >
      完成
    </button>
    <button
      type="button"
      class="widget-menu-item"
      role="menuitem"
      @click="emit('focusTask', menu.task)"
    >
      <template v-if="!focusPhase"> 开始专注 {{ focusMinutes }} 分钟 </template>
      <template
        v-else-if="focusPhase === 'work' && focusTaskId !== menu.task.id"
      >
        切换到这个任务
      </template>
      <template v-else> 查看进行中的专注 </template>
    </button>
    <button
      type="button"
      class="widget-menu-item"
      role="menuitem"
      @click="emit('openTask', menu.task)"
    >
      打开页面
    </button>
    <button
      type="button"
      class="widget-menu-item"
      role="menuitem"
      @click="emit('openColor', menu.task)"
    >
      修改背景颜色
    </button>
    <div class="widget-menu-line" />
    <button
      type="button"
      class="widget-menu-item is-danger"
      role="menuitem"
      @click="emit('delete', menu.task)"
    >
      删除
    </button>
  </div>
</template>

<style scoped>
.widget-menu {
  position: absolute;
  z-index: 12;
  width: 152px;
  padding: 4px;
  background-color: var(--wg-dialog);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 0;
}

.widget-menu-item {
  display: block;
  width: 100%;
  padding: 7px 10px;
  background-color: transparent;
  border: 0;
  font-size: var(--ld-fs-caption);
  text-align: left;
  color: var(--wg-text);
  cursor: pointer;
}

.widget-menu-item:hover {
  background-color: rgba(255, 255, 255, 0.1);
}

.widget-menu-item.is-danger {
  color: #ffb4ab;
}

.widget-menu-item.is-danger:hover {
  background-color: rgba(224, 90, 78, 0.2);
}

.widget-menu-line {
  height: 1px;
  margin: 4px 0;
  background-color: rgba(255, 255, 255, 0.12);
}
</style>
