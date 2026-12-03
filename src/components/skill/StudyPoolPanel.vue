<script setup lang="ts">
import { computed, ref } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import type { CardWithState } from '@/data/services/skillService';
import { dueLabelOf } from '@/utils/cardFormat';
import { useSkillStore } from '@/stores/skill';
import { useToast } from '@/composables/useToast';

const props = defineProps<{ cards: CardWithState[] }>();

const emit = defineEmits<{ close: [] }>();

const skill = useSkillStore();
const { showToast } = useToast();

const tab = ref<'out' | 'in'>('out');
const selected = ref<string[]>([]);
const busy = ref(false);

const unselected = computed(() =>
  props.cards.filter((item) => item.state.in_study_pool !== 1),
);
const inPool = computed(() =>
  props.cards.filter((item) => item.state.in_study_pool === 1),
);
const items = computed(() =>
  tab.value === 'out' ? unselected.value : inPool.value,
);
const allSelected = computed(
  () =>
    items.value.length > 0 &&
    items.value.every((item) => selected.value.includes(item.card.id)),
);

function isSelected(cardId: string): boolean {
  return selected.value.includes(cardId);
}

function toggleCard(cardId: string): void {
  selected.value = isSelected(cardId)
    ? selected.value.filter((id) => id !== cardId)
    : [...selected.value, cardId];
}

function switchTab(next: 'out' | 'in'): void {
  tab.value = next;
  selected.value = [];
}

function toggleAll(): void {
  selected.value = allSelected.value
    ? []
    : items.value.map((item) => item.card.id);
}

async function apply(): Promise<void> {
  if (selected.value.length === 0 || busy.value) return;
  const ids = selected.value.slice();
  const nextInPool = tab.value === 'out';
  busy.value = true;
  try {
    const ok = await skill.setCardsStudyPool(ids, nextInPool);
    if (!ok) {
      showToast(skill.error || '操作失败');
      return;
    }
    showToast(
      nextInPool ? `已加入 ${ids.length} 张` : `已移出 ${ids.length} 张`,
    );
    selected.value = [];
    tab.value = nextInPool ? 'in' : 'out';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="pool-manager">
    <div class="pool-head">
      <div>
        <div class="page-eyebrow">STUDY POOL</div>
        <h2 class="pool-title">学习卡池</h2>
      </div>
      <div class="pool-actions">
        <PixelButton size="sm" variant="ghost" @click="toggleAll">
          {{ allSelected ? '取消全选' : '全选' }}
        </PixelButton>
        <PixelButton
          size="sm"
          :disabled="selected.length === 0 || busy"
          @click="apply"
        >
          {{
            tab === 'out'
              ? `加入学习（${selected.length}）`
              : `移出学习（${selected.length}）`
          }}
        </PixelButton>
        <PixelButton size="sm" variant="ghost" @click="emit('close')">
          关闭
        </PixelButton>
      </div>
    </div>

    <div class="pool-tabs">
      <button
        type="button"
        class="pool-tab"
        :class="{ 'is-active': tab === 'out' }"
        @click="switchTab('out')"
      >
        未加入 {{ unselected.length }}
      </button>
      <button
        type="button"
        class="pool-tab"
        :class="{ 'is-active': tab === 'in' }"
        @click="switchTab('in')"
      >
        已加入 {{ inPool.length }}
      </button>
    </div>

    <div class="pool-list">
      <label v-for="item in items" :key="item.card.id" class="pool-row">
        <input
          type="checkbox"
          :checked="isSelected(item.card.id)"
          @change="toggleCard(item.card.id)"
        />
        <span class="pool-front">{{ item.card.front }}</span>
        <span class="pool-meta">
          {{
            item.state.in_study_pool === 1 ? dueLabelOf(item.state) : '未加入'
          }}
        </span>
      </label>
      <div v-if="items.length === 0" class="empty">
        {{
          tab === 'out'
            ? '所有卡片都已加入学习卡池。'
            : '还没有卡片加入学习卡池。'
        }}
      </div>
    </div>

    <div class="pool-hint">加入卡池后，卡片才会进入每日复习队列。</div>
  </div>
</template>

<style scoped>
.pool-manager {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 24px 28px 20px;
}

.pool-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.pool-title {
  margin: 0;
  font-size: var(--ld-fs-page-title);
  font-weight: 700;
  color: var(--ld-ink);
}

.pool-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.pool-tabs {
  display: flex;
  margin-top: 18px;
  border-bottom: 1px solid var(--ld-line);
}

.pool-tab {
  padding: 8px 12px;
  background: none;
  border: 0;
  border-bottom: 2px solid transparent;
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
  cursor: pointer;
}

.pool-tab.is-active {
  border-bottom-color: var(--ld-accent);
  font-weight: 700;
  color: var(--ld-ink);
}

.pool-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  margin-top: 4px;
}

.pool-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 4px;
  border-bottom: 1px dashed var(--ld-line);
  cursor: pointer;
}

.pool-row input {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  accent-color: var(--ld-accent);
}

.pool-front {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
}

.pool-meta {
  flex-shrink: 0;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.pool-hint {
  margin-top: 10px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}
</style>
