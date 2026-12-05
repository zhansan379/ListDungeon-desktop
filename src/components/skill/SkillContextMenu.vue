<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import type { DeckGroupRow } from '@/data/rows';

const props = defineProps<{
  menu: { kind: 'deck' | 'group' | 'chapter'; x: number; y: number } | null;
  groups: DeckGroupRow[];
}>();

const { t } = useI18n();
const { labels } = useUiMode();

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
          {{ t('skill.index.menuRename') }}
        </button>
        <div class="ctx-divider" />
        <button type="button" class="ctx-item" @click="emit('moveDeck', null)">
          {{
            t('skill.index.moveGroup', {
              group: t('common.ungrouped'),
            })
          }}
        </button>
        <button
          v-for="group in groups"
          :key="group.id"
          type="button"
          class="ctx-item"
          @click="emit('moveDeck', group.id)"
        >
          {{ t('skill.index.moveGroup', { group: group.name }) }}
        </button>
        <div class="ctx-divider" />
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteDeck')"
        >
          {{ labels.deleteDeck }}
        </button>
      </template>
      <template v-else-if="menu.kind === 'group'">
        <button type="button" class="ctx-item" @click="emit('renameGroup')">
          {{
            t('skill.manage.renameTitle', { entity: t('skill.groups.entity') })
          }}
        </button>
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteGroup')"
        >
          {{ t('skill.groups.deleteTitle') }}
        </button>
      </template>
      <template v-else>
        <button type="button" class="ctx-item" @click="emit('renameChapter')">
          {{ t('skill.chapters.renameTitle') }}
        </button>
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteChapter')"
        >
          {{ t('skill.chapters.deleteTitle') }}
        </button>
      </template>
    </div>
  </Teleport>
</template>
