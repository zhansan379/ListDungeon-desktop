<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import type {
  BuiltinCard,
  BuiltinCategory,
  BuiltinDeck,
} from '@/data/builtinDecks';
import type { DeckSummary } from '@/data/services/skillService';
import { useSkillStore } from '@/stores/skill';
import { useToast } from '@/composables/useToast';

const props = defineProps<{ visible: boolean }>();

const emit = defineEmits<{
  close: [];
  /** 已存在或刚添加成功：由页面负责切到该技能系 */
  pick: [deckId: string];
}>();

const skill = useSkillStore();
const { showToast } = useToast();

const query = ref('');
const busyId = ref('');
const updatingId = ref('');
const decks = ref<BuiltinDeck[]>([]);
const categories = ref<BuiltinCategory[]>([]);
const activeCategory = ref('all');
const activeSub = ref('all');
const selectedId = ref('');
const loading = ref(false);

const activeCategoryItem = computed(
  () =>
    categories.value.find((item) => item.key === activeCategory.value) ??
    categories.value[0],
);
const subs = computed(() => activeCategoryItem.value?.subs ?? []);

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return decks.value.filter((item) => {
    if (
      activeCategory.value !== 'all' &&
      item.category !== activeCategory.value
    ) {
      return false;
    }
    if (activeSub.value !== 'all' && item.subcategory !== activeSub.value) {
      return false;
    }
    if (!keyword) return true;
    return (
      item.name.toLowerCase().includes(keyword) ||
      item.description.toLowerCase().includes(keyword) ||
      item.category.includes(keyword) ||
      item.subcategory.includes(keyword)
    );
  });
});

const selected = computed(
  () => decks.value.find((item) => item.id === selectedId.value) ?? null,
);

function existingSummary(item: BuiltinDeck): DeckSummary | null {
  return skill.decks.find((entry) => entry.deck.builtin_id === item.id) ?? null;
}

function existingId(item: BuiltinDeck): string {
  return existingSummary(item)?.deck.id ?? '';
}

function existingVersion(item: BuiltinDeck): number {
  return existingSummary(item)?.deck.builtin_version ?? 0;
}

function updateAvailable(item: BuiltinDeck): boolean {
  return existingId(item) !== '' && existingVersion(item) < (item.version ?? 1);
}

function categoryLabel(key: string): string {
  return categories.value.find((item) => item.key === key)?.label ?? key;
}

function subcategoryLabel(item: BuiltinDeck): string {
  const category = categories.value.find(
    (entry) => entry.key === item.category,
  );
  const sub = category?.subs.find((entry) => entry.key === item.subcategory);
  return sub && sub.key !== 'all' ? sub.label : '';
}

function deckMeta(item: BuiltinDeck): string {
  const parts = [`${item.cards.length} 张`, categoryLabel(item.category)];
  const sub = subcategoryLabel(item);
  if (sub) parts.push(sub);
  return parts.join(' · ');
}

const detailChapters = computed(() => {
  const item = selected.value;
  if (!item) return [];
  const buckets = new Map<string, BuiltinCard[]>();
  for (const card of item.cards) {
    const key = card.chapter?.trim() || '未分章';
    const bucket = buckets.get(key);
    if (bucket) bucket.push(card);
    else buckets.set(key, [card]);
  }
  return [...buckets.entries()].map(([name, cards]) => ({ name, cards }));
});

function selectCategory(key: string): void {
  activeCategory.value = key;
  activeSub.value = 'all';
}

function selectDeck(item: BuiltinDeck): void {
  selectedId.value = item.id;
}

async function loadBuiltin(): Promise<void> {
  if (decks.value.length > 0 || loading.value) return;
  loading.value = true;
  try {
    const module = await import('@/data/builtinDecks');
    decks.value = module.BUILTIN_DECKS;
    categories.value = module.BUILTIN_CATEGORIES;
    if (!selectedId.value && decks.value[0]) {
      selectedId.value = decks.value[0].id;
    }
  } finally {
    loading.value = false;
  }
}

async function addDeck(item: BuiltinDeck): Promise<void> {
  if (busyId.value) return;
  busyId.value = item.id;
  try {
    const deckId = await skill.addBuiltinDeck(item);
    if (!deckId) {
      showToast(skill.error || '添加失败');
      return;
    }
    showToast(`已添加「${item.name}」`);
    emit('pick', deckId);
  } finally {
    busyId.value = '';
  }
}

function openExisting(item: BuiltinDeck): void {
  const deckId = existingId(item);
  if (!deckId) return;
  emit('pick', deckId);
}

async function addCopy(item: BuiltinDeck): Promise<void> {
  if (busyId.value) return;
  busyId.value = item.id;
  try {
    const deckId = await skill.addBuiltinDeck(item, { allowDuplicate: true });
    if (!deckId) {
      showToast(skill.error || '创建副本失败');
      return;
    }
    showToast(`已创建「${item.name}」副本`);
    emit('pick', deckId);
  } finally {
    busyId.value = '';
  }
}

async function updateDeck(item: BuiltinDeck): Promise<void> {
  const deckId = existingId(item);
  if (!deckId || updatingId.value) return;
  updatingId.value = item.id;
  try {
    const ok = await skill.syncBuiltinDeck(deckId, item);
    if (!ok) {
      showToast(skill.error || '更新失败');
      return;
    }
    showToast(`「${item.name}」已更新到 v${item.version ?? 1}`);
  } finally {
    updatingId.value = '';
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) void loadBuiltin();
  },
);

watch(filtered, (list) => {
  if (list.length === 0) {
    selectedId.value = '';
    return;
  }
  if (!list.some((item) => item.id === selectedId.value)) {
    selectedId.value = list[0]?.id ?? '';
  }
});
</script>

<template>
  <PixelModal
    :visible="visible"
    title="内置题库"
    size="lg"
    @close="emit('close')"
  >
    <div class="builtin-toolbar">
      <input
        v-model="query"
        class="text-input builtin-search"
        placeholder="搜索题库"
        aria-label="搜索题库"
      />

      <div class="builtin-cats" role="group" aria-label="题库分类">
        <button
          v-for="category in categories"
          :key="category.key"
          type="button"
          class="builtin-cat"
          :class="{ 'is-active': activeCategory === category.key }"
          @click="selectCategory(category.key)"
        >
          {{ category.label }}
        </button>
      </div>

      <div v-if="subs.length > 1" class="builtin-subs">
        <button
          v-for="sub in subs"
          :key="sub.key"
          type="button"
          class="builtin-sub"
          :class="{ 'is-active': activeSub === sub.key }"
          @click="activeSub = sub.key"
        >
          {{ sub.label }}
        </button>
      </div>
    </div>

    <div v-if="loading" class="empty" role="status">正在加载内置题库…</div>

    <div v-else class="builtin-browser">
      <div class="builtin-side">
        <button
          v-for="item in filtered"
          :key="item.id"
          type="button"
          class="builtin-item"
          :class="{ 'is-active': item.id === selectedId }"
          @click="selectDeck(item)"
        >
          <span class="builtin-name">{{ item.name }}</span>
          <span class="builtin-desc">{{ item.description }}</span>
          <span class="builtin-meta">
            {{ deckMeta(item) }}
            <span v-if="existingId(item)" class="builtin-added">已添加</span>
          </span>
        </button>
        <div v-if="filtered.length === 0" class="empty">没有匹配的题库。</div>
      </div>

      <div v-if="selected" class="builtin-detail">
        <div class="builtin-detail-head">
          <div class="builtin-detail-main">
            <div class="builtin-detail-name">{{ selected.name }}</div>
            <div class="builtin-detail-meta">
              <span>{{ deckMeta(selected) }}</span>
              <span v-if="selected.stars" class="builtin-stars">
                <PixelIcon
                  name="star"
                  :size="12"
                  tone="warn"
                  aria-hidden="true"
                />
                {{ selected.stars }}
              </span>
              <span>v{{ selected.version ?? 1 }}</span>
            </div>
          </div>
          <span v-if="existingId(selected)" class="builtin-badge">
            已添加
          </span>
        </div>

        <p class="builtin-detail-desc">{{ selected.description }}</p>

        <div class="builtin-detail-actions">
          <template v-if="!existingId(selected)">
            <PixelButton
              size="sm"
              :disabled="busyId !== ''"
              @click="addDeck(selected)"
            >
              {{ busyId === selected.id ? '添加中…' : '添加' }}
            </PixelButton>
          </template>
          <template v-else>
            <PixelButton size="sm" @click="openExisting(selected)">
              打开
            </PixelButton>
            <PixelButton
              size="sm"
              variant="ghost"
              :disabled="busyId !== ''"
              @click="addCopy(selected)"
            >
              {{ busyId === selected.id ? '创建中…' : '新建副本' }}
            </PixelButton>
            <PixelButton
              v-if="updateAvailable(selected)"
              size="sm"
              variant="ghost"
              :disabled="updatingId !== ''"
              @click="updateDeck(selected)"
            >
              {{
                updatingId === selected.id
                  ? '更新中…'
                  : `检查更新（v${existingVersion(selected)} → v${selected.version ?? 1}）`
              }}
            </PixelButton>
          </template>
        </div>

        <div v-if="updateAvailable(selected)" class="builtin-update-note">
          内置题库有新增内容，更新会补入缺失卡片，不会覆盖已编辑的卡片。
        </div>

        <div class="builtin-chapters">
          <div
            v-for="chapter in detailChapters"
            :key="chapter.name"
            class="builtin-chapter"
          >
            <div class="builtin-chapter-head">
              <span class="builtin-chapter-name">{{ chapter.name }}</span>
              <span class="builtin-chapter-count">{{
                chapter.cards.length
              }}</span>
            </div>
            <div
              v-for="(card, index) in chapter.cards"
              :key="`${chapter.name}-${index}`"
              class="builtin-card"
              :title="card.back"
            >
              {{ card.front }}
            </div>
          </div>
        </div>
      </div>

      <div v-else class="builtin-detail is-empty">
        从左侧选择题库，查看章节和卡片内容。
      </div>
    </div>
  </PixelModal>
</template>

<style scoped>
.builtin-toolbar {
  margin-top: 8px;
}

.builtin-search {
  width: 100%;
  height: 32px;
  font-size: var(--ld-fs-caption);
}

.builtin-cats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;
}

.builtin-cat,
.builtin-sub {
  padding: 3px 8px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.builtin-cat.is-active,
.builtin-sub.is-active {
  color: var(--ld-on-accent);
  background-color: var(--ld-accent);
  border-color: var(--ld-stroke);
}

.builtin-subs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.builtin-browser {
  display: grid;
  grid-template-columns: 210px minmax(0, 1fr);
  gap: 10px;
  min-height: 300px;
  max-height: 400px;
  margin-top: 10px;
}

.builtin-side,
.builtin-detail {
  min-height: 0;
  overflow-y: auto;
}

.builtin-side {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 2px;
}

.builtin-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 7px 8px;
  text-align: left;
  background-color: var(--ld-surface);
  border: 1px solid transparent;
  cursor: pointer;
}

.builtin-item:hover {
  border-color: var(--ld-line);
}

.builtin-item.is-active {
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.builtin-name {
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  color: var(--ld-ink);
}

.builtin-desc {
  display: -webkit-box;
  overflow: hidden;
  font-size: var(--ld-fs-micro);
  line-height: 1.5;
  color: var(--ld-text-soft);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.builtin-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.builtin-added {
  padding: 0 4px;
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border: 1px solid var(--ld-accent);
}

.builtin-detail {
  padding: 10px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
}

.builtin-detail.is-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.builtin-detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.builtin-detail-main {
  min-width: 0;
}

.builtin-detail-name {
  font-size: var(--ld-fs-body);
  font-weight: 700;
  color: var(--ld-ink);
}

.builtin-detail-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.builtin-stars {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--ld-warn);
}

.builtin-badge {
  flex: none;
  padding: 1px 5px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border: 1px solid var(--ld-accent);
}

.builtin-detail-desc {
  margin: 8px 0 0;
  font-size: var(--ld-fs-caption);
  line-height: 1.6;
  color: var(--ld-text-soft);
}

.builtin-detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.builtin-update-note {
  margin-top: 8px;
  padding: 6px 8px;
  font-size: var(--ld-fs-micro);
  line-height: 1.5;
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border: 1px dashed var(--ld-accent);
}

.builtin-chapters {
  margin-top: 10px;
}

.builtin-chapter + .builtin-chapter {
  margin-top: 8px;
}

.builtin-chapter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 4px;
  background-color: var(--ld-panel);
  border-bottom: 1px solid var(--ld-line);
}

.builtin-chapter-name {
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  color: var(--ld-ink);
}

.builtin-chapter-count {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.builtin-card {
  display: -webkit-box;
  overflow: hidden;
  padding: 4px 6px;
  border-bottom: 1px dashed var(--ld-line);
  font-size: var(--ld-fs-caption);
  line-height: 1.5;
  color: var(--ld-text);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

@media (max-width: 1180px) {
  .builtin-browser {
    grid-template-columns: 180px minmax(0, 1fr);
  }
}
</style>
