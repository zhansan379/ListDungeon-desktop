<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import type { NoteGroupRow } from '@/data/rows';
import { useI18n } from '@/i18n';

const props = defineProps<{
  menu: { noteId: string; groupId: string | null; x: number; y: number } | null;
  groups: NoteGroupRow[];
}>();

const emit = defineEmits<{
  close: [];
  move: [noteId: string, groupId: string | null];
  remove: [noteId: string];
}>();

const { t } = useI18n();
const menuEl = ref<HTMLElement | null>(null);
const pos = ref({ left: 0, top: 0 });
const placed = ref(false);
const EDGE = 8;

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
      class="ctx-menu note-card-menu"
      :style="{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: placed ? 'visible' : 'hidden',
      }"
      @mouseleave="emit('close')"
      @contextmenu.prevent
    >
      <div class="note-card-menu-label">{{ t('note.moveTo') }}</div>
      <button
        type="button"
        class="ctx-item"
        :class="{ 'is-current': menu.groupId === null }"
        @click="emit('move', menu.noteId, null)"
      >
        {{ t('common.ungrouped') }}
      </button>
      <button
        v-for="group in groups"
        :key="group.id"
        type="button"
        class="ctx-item"
        :class="{ 'is-current': menu.groupId === group.id }"
        @click="emit('move', menu.noteId, group.id)"
      >
        {{ group.name }}
      </button>
      <div class="ctx-divider" />
      <button
        type="button"
        class="ctx-item is-danger"
        @click="emit('remove', menu.noteId)"
      >
        {{ t('note.delete') }}
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.note-card-menu {
  min-width: 160px;
}

.note-card-menu-label {
  padding: 4px var(--ld-space-10) 6px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
}

.ctx-item.is-current {
  color: var(--ld-accent-deep);
  font-weight: 700;
}
</style>
