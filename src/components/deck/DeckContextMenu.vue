<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import type { DeckGroupRow } from '@/data/rows';
import type { CardWithState } from '@/data/services/deckService';

const props = defineProps<{
  menu: {
    kind: 'deck' | 'group' | 'chapter' | 'card';
    x: number;
    y: number;
  } | null;
  groups: DeckGroupRow[];
  /** 右键卡片的操作菜单数据 */
  card?: CardWithState | null;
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
  editCard: [];
  copyCardTitle: [];
  toggleFavoriteCard: [];
  togglePoolCard: [];
  deleteCard: [];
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
          {{ t('deck.index.menuRename') }}
        </button>
        <div class="ctx-divider" />
        <button type="button" class="ctx-item" @click="emit('moveDeck', null)">
          {{
            t('deck.index.moveGroup', {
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
          {{ t('deck.index.moveGroup', { group: group.name }) }}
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
      <template v-else-if="menu.kind === 'card'">
        <button type="button" class="ctx-item" @click="emit('editCard')">
          {{ t('deck.preview.editCard') }}
        </button>
        <button type="button" class="ctx-item" @click="emit('copyCardTitle')">
          {{ t('deck.preview.copyCardTitle') }}
        </button>
        <button
          type="button"
          class="ctx-item"
          @click="emit('toggleFavoriteCard')"
        >
          {{
            card?.card.is_favorite === 1
              ? t('deck.card.unfavorite')
              : t('deck.card.favorite')
          }}
        </button>
        <button type="button" class="ctx-item" @click="emit('togglePoolCard')">
          {{
            card?.state.in_study_pool === 1
              ? t('deck.preview.removeStudy')
              : t('deck.preview.addToStudy')
          }}
        </button>
        <div class="ctx-divider" />
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteCard')"
        >
          {{ t('deck.card.deleteTitle') }}
        </button>
      </template>
      <template v-else-if="menu.kind === 'group'">
        <button type="button" class="ctx-item" @click="emit('renameGroup')">
          {{
            t('deck.manage.renameTitle', { entity: t('deck.groups.entity') })
          }}
        </button>
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteGroup')"
        >
          {{ t('deck.groups.deleteTitle') }}
        </button>
      </template>
      <template v-else>
        <button type="button" class="ctx-item" @click="emit('renameChapter')">
          {{ t('deck.chapters.renameTitle') }}
        </button>
        <button
          type="button"
          class="ctx-item is-danger"
          @click="emit('deleteChapter')"
        >
          {{ t('deck.chapters.deleteTitle') }}
        </button>
      </template>
    </div>
  </Teleport>
</template>
