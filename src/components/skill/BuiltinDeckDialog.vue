<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import type { BuiltinDeck } from '@/data/builtinDecks';
import { useSkillStore } from '@/stores/skill';
import { useToast } from '@/composables/useToast';

const props = defineProps<{ visible: boolean }>();

const emit = defineEmits<{
  close: [];
  /** 已存在或刚添加成功：由页面负责切到该技能系 */
  pick: [deckId: string];
}>();

const CATEGORY_LABELS: Record<string, string> = {
  code: '编程',
  testing: '测试',
  os: '操作系统',
  db: '数据库',
  network: '网络',
  algo: '算法',
  arch: '架构',
  tools: '工具',
};

const skill = useSkillStore();
const { showToast } = useToast();

const query = ref('');
const busyId = ref('');
const decks = ref<BuiltinDeck[]>([]);
const loading = ref(false);

const list = computed(() => {
  const kw = query.value.trim().toLowerCase();
  if (!kw) return decks.value;
  return decks.value.filter(
    (item) =>
      item.name.toLowerCase().includes(kw) ||
      item.description.toLowerCase().includes(kw) ||
      item.category.includes(kw),
  );
});

function categoryLabel(key: string): string {
  return CATEGORY_LABELS[key] ?? key;
}

function existingId(item: BuiltinDeck): string {
  return (
    skill.decks.find((entry) => entry.deck.builtin_id === item.id)?.deck.id ??
    ''
  );
}

async function loadBuiltin(): Promise<void> {
  if (decks.value.length > 0 || loading.value) return;
  loading.value = true;
  try {
    const module = await import('@/data/builtinDecks');
    decks.value = module.BUILTIN_DECKS;
  } finally {
    loading.value = false;
  }
}

async function pick(item: BuiltinDeck): Promise<void> {
  if (busyId.value) return;
  busyId.value = item.id;
  try {
    const existing = existingId(item);
    let deckId = existing;
    if (!existing) deckId = (await skill.addBuiltinDeck(item)) ?? '';
    if (!deckId) {
      showToast('添加失败');
      return;
    }
    await skill.loadDecks();
    showToast(existing ? '已打开该技能系' : `已添加「${item.name}」`);
    emit('pick', deckId);
  } finally {
    busyId.value = '';
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) void loadBuiltin();
  },
);
</script>

<template>
  <PixelModal :visible="visible" title="内置题库" @close="emit('close')">
    <input v-model="query" class="text-input" placeholder="搜索题库" />
    <div class="builtin-list">
      <div v-if="loading" class="empty" role="status">正在加载内置题库…</div>
      <div v-for="item in list" :key="item.id" class="builtin-item">
        <div class="builtin-main">
          <div class="builtin-name">{{ item.name }}</div>
          <div class="builtin-desc">{{ item.description }}</div>
          <div class="builtin-meta">
            {{ item.cards.length }} 张 · {{ categoryLabel(item.category) }}
          </div>
        </div>
        <PixelButton size="sm" :disabled="busyId !== ''" @click="pick(item)">
          {{ existingId(item) ? '已添加' : '添加' }}
        </PixelButton>
      </div>
    </div>
  </PixelModal>
</template>

<style scoped>
.builtin-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 420px;
  margin-top: 10px;
  overflow-y: auto;
}

.builtin-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
}

.builtin-main {
  flex: 1;
  min-width: 0;
}

.builtin-name {
  font-size: var(--ld-fs-body-sm);
  font-weight: 600;
  color: var(--ld-ink);
}

.builtin-desc {
  display: -webkit-box;
  overflow: hidden;
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  line-height: 1.5;
  color: var(--ld-text-soft);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.builtin-meta {
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}
</style>
