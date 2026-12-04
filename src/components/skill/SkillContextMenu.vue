<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import type { DeckGroupRow } from '@/data/rows';

const props = defineProps<{
  menu: { kind: 'deck' | 'group' | 'chapter'; x: number; y: number } | null;
  groups: DeckGroupRow[];
}>();

const emit = defineEmits<{
  close: [];
  renameDeck: [];
  deleteDeck: [];
  moveDeck: [groupId: string | null];
  renameGroup: [];
  deleteGroup: [];
  renameChapter: [];
  deleteChapter: [];
}>();

const menuEl = ref<HTMLElement | null>(null);
const pos = ref({ left: 0, top: 0 });
const placed = ref(false);

/** 贴着窗口右/下边缘时向左/上翻转，避免菜单超出可视区域。 */
const VIEWPORT_EDGE = 8;

watch(
  () => props.menu,
  async (menu) => {
    if (!menu) return;
    placed.value = false;
    pos.value = { left: menu.x, top: menu.y };
    await nextTick();
    const el = menuEl.value;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const maxLeft = window.innerWidth - width - VIEWPORT_EDGE;
    const maxTop = window.innerHeight - height - VIEWPORT_EDGE;
    pos.value = {
      left:
        menu.x > maxLeft
          ? Math.max(VIEWPORT_EDGE, menu.x - width)
          : Math.max(VIEWPORT_EDGE, menu.x),
      top: Math.max(VIEWPORT_EDGE, Math.min(menu.y, maxTop)),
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
      class="ctx-menu"
      :style="{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: placed ? 'visible' : 'hidden',
      }"
      @mouseleave="emit('close')"
    >
      <template v-if="menu.kind === 'deck'">
        <button type="button" class="ctx-item" @click="emit('renameDeck')">
          重命名
        </button>
        <div class="ctx-divider" />
        <button type="button" class="ctx-item" @click="emit('moveDeck', null)">
          移到「未分组」
        </button>
        <button
          v-for="group in groups"
          :key="group.id"
          type="button"
          class="ctx-item"
          @click="emit('moveDeck', group.id)"
        >
          移到「{{ group.name }}」
        </button>
        <div class="ctx-divider" />
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteDeck')"
        >
          删除技能系
        </button>
      </template>
      <template v-else-if="menu.kind === 'group'">
        <button type="button" class="ctx-item" @click="emit('renameGroup')">
          重命名分组
        </button>
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteGroup')"
        >
          删除分组
        </button>
      </template>
      <template v-else>
        <button type="button" class="ctx-item" @click="emit('renameChapter')">
          重命名章节
        </button>
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteChapter')"
        >
          删除章节
        </button>
      </template>
    </div>
  </Teleport>
</template>
