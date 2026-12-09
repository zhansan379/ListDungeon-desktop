<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { NoteGroupRow } from '@/data/rows';
import { NOTE_COLORS, type NoteColor } from '@/domain/note';
import { useI18n } from '@/i18n';

const props = defineProps<{
  menu: {
    ids: string[];
    /** 选中的便签颜色一致时给当前色，混合则为 null */
    color: string | null;
    x: number;
    y: number;
  } | null;
  groups: NoteGroupRow[];
  /** 便签当前所在分组，移动列表里不再重复出现 */
  currentGroupId: string | null;
}>();

const emit = defineEmits<{
  close: [];
  color: [color: NoteColor];
  fold: [];
  newGroup: [];
  move: [groupId: string | null];
  remove: [];
  clear: [];
}>();

const { t } = useI18n();
const menuEl = ref<HTMLElement | null>(null);
const pos = ref({ left: 0, top: 0 });
const placed = ref(false);
const EDGE = 8;

const visibleGroups = computed(() =>
  props.groups.filter((group) => group.id !== props.currentGroupId),
);

watch(
  () => props.menu,
  async (menu) => {
    if (!menu) return;
    placed.value = false;
    pos.value = { left: menu.x, top: menu.y };
    await nextTick();
    const el = menuEl.value;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const maxLeft = window.innerWidth - rect.width - EDGE;
    const maxTop = window.innerHeight - rect.height - EDGE;
    pos.value = {
      left:
        menu.x > maxLeft
          ? Math.max(EDGE, menu.x - rect.width)
          : Math.max(EDGE, menu.x),
      top: Math.max(EDGE, Math.min(menu.y, maxTop)),
    };
    placed.value = true;
  },
  { immediate: true, flush: 'post' },
);
</script>

<template>
  <Teleport to="body">
    <div
      v-if="menu"
      ref="menuEl"
      class="ctx-menu note-selection-menu"
      :style="{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: placed ? 'visible' : 'hidden',
      }"
      @mouseleave="emit('close')"
      @contextmenu.prevent
    >
      <div class="note-selection-label">
        {{ t('note.selectedCount', { count: menu.ids.length }) }}
      </div>
      <button
        v-if="menu.ids.length >= 2"
        type="button"
        class="ctx-item"
        @click="emit('fold')"
      >
        {{ t('note.foldSelection') }}
      </button>
      <button type="button" class="ctx-item" @click="emit('newGroup')">
        {{ t('note.selectionNewGroup') }}
      </button>

      <template v-if="currentGroupId !== null || visibleGroups.length > 0">
        <div class="ctx-divider" />
        <div class="note-selection-label">{{ t('note.moveTo') }}</div>
        <button
          v-if="currentGroupId !== null"
          type="button"
          class="ctx-item"
          @click="emit('move', null)"
        >
          {{ t('common.ungrouped') }}
        </button>
        <button
          v-for="group in visibleGroups"
          :key="group.id"
          type="button"
          class="ctx-item"
          @click="emit('move', group.id)"
        >
          {{ group.name }}
        </button>
      </template>

      <div class="ctx-divider" />
      <div class="note-selection-label">{{ t('note.color') }}</div>
      <div class="note-selection-colors">
        <button
          v-for="color in NOTE_COLORS"
          :key="color.id"
          type="button"
          class="note-selection-color"
          :class="{ 'is-active': menu.color === color.id }"
          :style="{ backgroundColor: color.bg }"
          :aria-label="t(`note.colorName.${color.id}`)"
          :title="t(`note.colorName.${color.id}`)"
          @click="emit('color', color.id)"
        />
      </div>

      <div class="ctx-divider" />
      <button type="button" class="ctx-item is-danger" @click="emit('remove')">
        {{ t('note.deleteSelected') }}
      </button>
      <button type="button" class="ctx-item" @click="emit('clear')">
        {{ t('note.clearSelection') }}
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.note-selection-menu {
  width: 200px;
  max-height: min(560px, calc(100vh - 16px));
  overflow-y: auto;
}

.note-selection-label {
  padding: 4px var(--ld-space-10) 6px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  font-variant-numeric: tabular-nums;
}

.note-selection-colors {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 var(--ld-space-10) var(--ld-space-8);
}

.note-selection-color {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.16);
  border-radius: 50%;
  cursor: pointer;
}

.note-selection-color.is-active {
  box-shadow:
    0 0 0 2px var(--ld-surface),
    0 0 0 4px var(--ld-ink);
}
</style>
