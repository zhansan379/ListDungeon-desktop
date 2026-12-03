<script setup lang="ts">
import type { DeckGroupRow } from '@/data/rows';

defineProps<{
  menu: { kind: 'deck' | 'group'; x: number; y: number } | null;
  groups: DeckGroupRow[];
}>();

const emit = defineEmits<{
  renameDeck: [];
  deleteDeck: [];
  moveDeck: [groupId: string | null];
  renameGroup: [];
  deleteGroup: [];
}>();
</script>

<template>
  <Teleport to="body">
    <div
      v-if="menu"
      class="ctx-menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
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
      <template v-else>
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
    </div>
  </Teleport>
</template>
