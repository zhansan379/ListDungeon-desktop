<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import LdToast from '@/components/LdToast.vue';
import type {
  BuiltinCard,
  BuiltinCategory,
  BuiltinDeck,
} from '@/data/builtinDecks';
import type { DeckSummary } from '@/data/services/deckService';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { useDeckStore } from '@/stores/deck';
import { useToast } from '@/composables/useToast';

const emit = defineEmits<{ open: [deckId: string] }>();

const deckStore = useDeckStore();
const { toast, showToast } = useToast();
const { t } = useI18n();
const { labels } = useUiMode();

const query = ref('');
const busyId = ref('');
const updatingId = ref('');
const errorText = ref('');
const decks = ref<BuiltinDeck[]>([]);
const categories = ref<BuiltinCategory[]>([]);
const activeCategory = ref('all');
const activeSub = ref('all');
const selectedId = ref('');
const loading = ref(false);

const totalCards = computed(() =>
  decks.value.reduce((sum, item) => sum + item.cards.length, 0),
);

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
  return (
    deckStore.decks.find((entry) => entry.deck.builtin_id === item.id) ?? null
  );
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
  const parts = [
    t('deck.catalog.cardsCount', { count: item.cards.length }),
    categoryLabel(item.category),
  ];
  const sub = subcategoryLabel(item);
  if (sub) parts.push(sub);
  return parts.join(' · ');
}

const detailChapters = computed(() => {
  const item = selected.value;
  if (!item) return [];
  const buckets = new Map<string, BuiltinCard[]>();
  for (const card of item.cards) {
    const key = card.chapter?.trim() || t('deck.ungroupedChapter');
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
  errorText.value = '';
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
  errorText.value = '';
  try {
    const deckId = await deckStore.addBuiltinDeck(item);
    if (!deckId) {
      errorText.value = deckStore.error || t('deck.catalog.addFailed');
      return;
    }
    showToast(t('deck.builtinActions.addedToast', { name: item.name }));
  } finally {
    busyId.value = '';
  }
}

function openExisting(item: BuiltinDeck): void {
  const deckId = existingId(item);
  if (!deckId) return;
  emit('open', deckId);
}

async function addCopy(item: BuiltinDeck): Promise<void> {
  if (busyId.value) return;
  busyId.value = item.id;
  errorText.value = '';
  try {
    const deckId = await deckStore.addBuiltinDeck(item, {
      allowDuplicate: true,
    });
    if (!deckId) {
      errorText.value = deckStore.error || t('deck.catalog.copyFailed');
      return;
    }
    const copyName =
      deckStore.decks.find((entry) => entry.deck.id === deckId)?.deck.name ??
      labels.value.copyName(item.name);
    showToast(t('deck.catalog.copiedToast', { name: copyName }));
  } finally {
    busyId.value = '';
  }
}

async function updateDeck(item: BuiltinDeck): Promise<void> {
  const deckId = existingId(item);
  if (!deckId || updatingId.value) return;
  updatingId.value = item.id;
  errorText.value = '';
  try {
    const ok = await deckStore.syncBuiltinDeck(deckId, item);
    if (!ok) {
      errorText.value =
        deckStore.error || t('deck.builtinActions.updateFailed');
      return;
    }
    showToast(
      t('deck.builtinActions.updatedToast', {
        name: item.name,
        version: item.version ?? 1,
      }),
    );
  } finally {
    updatingId.value = '';
  }
}

watch(filtered, (list) => {
  if (list.length === 0) {
    selectedId.value = '';
    return;
  }
  if (!list.some((item) => item.id === selectedId.value)) {
    selectedId.value = list[0]?.id ?? '';
  }
});

onMounted(() => {
  void loadBuiltin();
});
</script>

<template>
  <div class="builtin-pane">
    <div class="builtin-toolbar">
      <div class="builtin-toolbar-head">
        <input
          v-model="query"
          class="text-input builtin-search"
          type="search"
          :placeholder="t('deck.index.searchBuiltinDecks')"
          :aria-label="t('deck.index.searchBuiltinDecks')"
          autocomplete="off"
          spellcheck="false"
        />
        <span v-if="!loading" class="builtin-count">
          {{
            t('deck.catalog.deckCount', {
              decks: decks.length,
              cards: totalCards,
            })
          }}
        </span>
      </div>

      <div
        class="builtin-cats"
        role="group"
        :aria-label="t('deck.catalog.categoriesLabel')"
      >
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

    <div v-if="loading" class="builtin-state" role="status">
      {{ t('deck.catalog.loading') }}
    </div>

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
            <span v-if="existingId(item)" class="builtin-added">{{
              t('deck.builtin.added')
            }}</span>
          </span>
        </button>
        <div v-if="filtered.length === 0" class="builtin-empty">
          {{ labels.noBuiltinMatch }}
        </div>
      </div>

      <div class="builtin-detail">
        <template v-if="selected">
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
              {{ t('deck.builtin.added') }}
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
                {{
                  busyId === selected.id
                    ? t('deck.builtin.adding')
                    : t('deck.builtin.add')
                }}
              </PixelButton>
            </template>
            <template v-else>
              <PixelButton size="sm" @click="openExisting(selected)">
                {{ t('deck.builtin.open') }}
              </PixelButton>
              <PixelButton
                size="sm"
                variant="ghost"
                :disabled="busyId !== ''"
                @click="addCopy(selected)"
              >
                {{
                  busyId === selected.id
                    ? t('deck.catalog.creating')
                    : labels.newCopy
                }}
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
                    ? t('deck.builtin.updating')
                    : t('deck.catalog.checkUpdate', {
                        from: existingVersion(selected),
                        to: selected.version ?? 1,
                      })
                }}
              </PixelButton>
            </template>
          </div>

          <div v-if="errorText" class="builtin-error" role="alert">
            {{ errorText }}
          </div>

          <div v-if="updateAvailable(selected)" class="builtin-update-note">
            {{ t('deck.catalog.updateNote') }}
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
              >
                {{ card.front }}
              </div>
            </div>
          </div>
        </template>

        <div v-else class="builtin-detail is-empty">
          {{ t('deck.catalog.pickHint') }}
        </div>
      </div>
    </div>

    <LdToast v-if="toast" :text="toast.text" />
  </div>
</template>

<style scoped>
.builtin-pane {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.builtin-toolbar {
  flex: none;
  padding: var(--ld-space-14) var(--ld-space-28) var(--ld-space-12);
  border-bottom: var(--ld-stroke-w) solid var(--ld-stroke);
}

.builtin-toolbar-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ld-space-8) var(--ld-space-14);
}

.builtin-search {
  width: 100%;
  max-width: 420px;
  height: 32px;
  font-size: var(--ld-fs-caption);
}

.builtin-count {
  margin-left: auto;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  white-space: nowrap;
}

.builtin-cats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: var(--ld-space-10);
}

.builtin-cat,
.builtin-sub {
  padding: 3px var(--ld-space-8);
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.builtin-cat:hover,
.builtin-sub:hover {
  color: var(--ld-ink);
  border-color: var(--ld-accent);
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

.builtin-state {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.builtin-browser {
  display: grid;
  flex: 1;
  grid-template-columns: 300px minmax(0, 1fr);
  min-height: 0;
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
  padding: var(--ld-space-14) var(--ld-space-12) var(--ld-space-36)
    var(--ld-space-28);
  border-right: 1px dashed var(--ld-line);
}

.builtin-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: var(--ld-space-8) var(--ld-space-10);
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

.builtin-empty {
  padding: var(--ld-space-24) 4px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.builtin-detail {
  padding: var(--ld-space-18) var(--ld-space-28) var(--ld-space-40)
    var(--ld-space-18);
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
  gap: var(--ld-space-8);
}

.builtin-detail-main {
  min-width: 0;
}

.builtin-detail-name {
  font-size: var(--ld-fs-section);
  font-weight: 700;
  color: var(--ld-ink);
}

.builtin-detail-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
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
  margin: var(--ld-space-8) 0 0;
  font-size: var(--ld-fs-caption);
  line-height: 1.6;
  color: var(--ld-text-soft);
}

.builtin-detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: var(--ld-space-12);
}

.builtin-error {
  margin-top: var(--ld-space-10);
  padding: 7px var(--ld-space-8);
  font-size: var(--ld-fs-caption);
  color: var(--ld-danger-text);
  background-color: var(--ld-danger-soft);
  border: 1px solid var(--ld-danger);
}

.builtin-update-note {
  margin-top: var(--ld-space-10);
  padding: 6px var(--ld-space-8);
  font-size: var(--ld-fs-micro);
  line-height: 1.5;
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border: 1px dashed var(--ld-accent);
}

.builtin-chapters {
  margin-top: var(--ld-space-14);
}

.builtin-chapter + .builtin-chapter {
  margin-top: var(--ld-space-10);
}

.builtin-chapter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8);
  padding: 4px 6px;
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
  .builtin-toolbar {
    padding-right: var(--ld-space-18);
    padding-left: var(--ld-space-18);
  }

  .builtin-browser {
    grid-template-columns: 250px minmax(0, 1fr);
  }

  .builtin-side {
    padding-left: var(--ld-space-18);
  }

  .builtin-detail {
    padding-right: var(--ld-space-18);
  }
}
</style>
