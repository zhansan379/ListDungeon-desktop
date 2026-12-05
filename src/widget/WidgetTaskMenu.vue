<script setup lang="ts">
import { useI18n } from '@/i18n';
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

const { t } = useI18n();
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
      {{ t('widget.menu.complete') }}
    </button>
    <button
      type="button"
      class="widget-menu-item"
      role="menuitem"
      @click="emit('focusTask', menu.task)"
    >
      <template v-if="!focusPhase">
        {{ t('widget.menu.startFocus', { minutes: focusMinutes }) }}
      </template>
      <template
        v-else-if="focusPhase === 'work' && focusTaskId !== menu.task.id"
      >
        {{ t('widget.menu.switchTask') }}
      </template>
      <template v-else> {{ t('widget.menu.viewFocus') }} </template>
    </button>
    <button
      type="button"
      class="widget-menu-item"
      role="menuitem"
      @click="emit('openTask', menu.task)"
    >
      {{ t('widget.menu.openPage') }}
    </button>
    <button
      type="button"
      class="widget-menu-item"
      role="menuitem"
      @click="emit('openColor', menu.task)"
    >
      {{ t('widget.menu.changeColor') }}
    </button>
    <div class="widget-menu-line" />
    <button
      type="button"
      class="widget-menu-item is-danger"
      role="menuitem"
      @click="emit('delete', menu.task)"
    >
      {{ t('common.delete') }}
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
  padding: 7px var(--ld-space-10);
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
