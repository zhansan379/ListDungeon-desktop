<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import type { CardWithState, StudyQuota } from '@/data/services/skillService';
import type { DeckRow } from '@/data/rows';
import { getStudyQuota } from '@/data/services/skillService';
import { DAY_MS, localDate } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import { getDatabase } from '@/platform/db';
import { dueLabelOf } from '@/utils/cardFormat';
import { plainFlashcardText } from '@/utils/flashcardMarkdown';
import { useSkillStore } from '@/stores/skill';
import { useToast } from '@/composables/useToast';

const props = defineProps<{
  cards: CardWithState[];
  chapters: DeckRow[];
}>();

const emit = defineEmits<{ close: [] }>();

const UNGROUPED_KEY = '__ungrouped';

const skill = useSkillStore();
const { showToast } = useToast();

const tab = ref<'out' | 'in'>('out');
const selected = ref<string[]>([]);
const autoIds = ref<string[]>([]);
const busy = ref(false);
const quota = ref<StudyQuota>({ limit: 10, used: 0 });
const now = ref(Date.now());
const openGroups = ref<Record<string, boolean>>({});

const unselected = computed(() =>
  props.cards.filter((item) => item.state.in_study_pool !== 1),
);
const inPool = computed(() =>
  props.cards.filter((item) => item.state.in_study_pool === 1),
);

const tabCards = computed(() =>
  tab.value === 'out' ? unselected.value : inPool.value,
);

interface PoolGroup {
  key: string;
  name: string;
  cards: CardWithState[];
}

const groups = computed<PoolGroup[]>(() => {
  const known = new Set(props.chapters.map((chapter) => chapter.id));
  const buckets = new Map<string, CardWithState[]>();
  for (const item of tabCards.value) {
    const chapterId = item.card.chapter_id ?? '';
    const key = chapterId && known.has(chapterId) ? chapterId : UNGROUPED_KEY;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }

  const result: PoolGroup[] = [];
  for (const chapter of props.chapters) {
    const cards = buckets.get(chapter.id) ?? [];
    if (cards.length > 0) {
      result.push({ key: chapter.id, name: chapter.name, cards });
    }
  }
  const ungrouped = buckets.get(UNGROUPED_KEY) ?? [];
  if (ungrouped.length > 0) {
    result.push({ key: UNGROUPED_KEY, name: '未分章', cards: ungrouped });
  }
  return result;
});

const selectedSet = computed(() => new Set(selected.value));
const selectedCount = computed(() => selected.value.length);

const remaining = computed(() =>
  Math.max(0, quota.value.limit - quota.value.used),
);

const selectedOverLimit = computed(
  () => tab.value === 'out' && selectedCount.value > remaining.value,
);

const allSelected = computed(
  () =>
    tabCards.value.length > 0 &&
    tabCards.value.every((item) => selectedSet.value.has(item.card.id)),
);

function isSelected(cardId: string): boolean {
  return selectedSet.value.has(cardId);
}

function groupAllSelected(group: PoolGroup): boolean {
  return (
    group.cards.length > 0 &&
    group.cards.every((item) => selectedSet.value.has(item.card.id))
  );
}

function groupSomeSelected(group: PoolGroup): boolean {
  const count = group.cards.filter((item) =>
    selectedSet.value.has(item.card.id),
  ).length;
  return count > 0 && count < group.cards.length;
}

function isGroupOpen(key: string): boolean {
  return openGroups.value[key] ?? true;
}

function toggleGroupOpen(key: string): void {
  openGroups.value = { ...openGroups.value, [key]: !isGroupOpen(key) };
}

function toggleCard(cardId: string): void {
  if (isSelected(cardId)) {
    selected.value = selected.value.filter((id) => id !== cardId);
    autoIds.value = autoIds.value.filter((id) => id !== cardId);
    return;
  }
  selected.value = [...selected.value, cardId];
}

function toggleGroup(group: PoolGroup): void {
  const ids = group.cards.map((item) => item.card.id);
  if (groupAllSelected(group)) {
    selected.value = selected.value.filter((id) => !ids.includes(id));
    autoIds.value = autoIds.value.filter((id) => !ids.includes(id));
    return;
  }
  const chosen = new Set(selected.value);
  selected.value = [...selected.value, ...ids.filter((id) => !chosen.has(id))];
}

function toggleAll(): void {
  const ids = tabCards.value.map((item) => item.card.id);
  if (allSelected.value) {
    selected.value = selected.value.filter((id) => !ids.includes(id));
    autoIds.value = autoIds.value.filter((id) => !ids.includes(id));
    return;
  }
  const chosen = new Set(selected.value);
  selected.value = [...selected.value, ...ids.filter((id) => !chosen.has(id))];
}

function switchTab(next: 'out' | 'in'): void {
  tab.value = next;
  selected.value = [];
  autoIds.value = [];
}

async function loadQuota(): Promise<void> {
  now.value = Date.now();
  try {
    const db = await getDatabase();
    quota.value = await getStudyQuota(db, localDate(now.value, getTimeZone()));
  } catch {
    // 额度读不到时不阻塞手动选卡，按默认上限展示。
  }
}

async function fill(mode: 'order' | 'random'): Promise<void> {
  await loadQuota();
  if (tab.value !== 'out') tab.value = 'out';

  const manual = new Set(
    selected.value.filter((id) => !autoIds.value.includes(id)),
  );
  // 按屏幕上章节分组的顺序补位，和面板里看到的前几张一致。
  const pool = groups.value
    .flatMap((group) => group.cards)
    .filter((item) => !manual.has(item.card.id));
  if (pool.length === 0) {
    showToast('没有可补位的未选卡片');
    return;
  }

  const room = Math.max(remaining.value - manual.size, 0);
  if (room === 0) {
    showToast(
      remaining.value === 0 ? '今日新学额度已用完' : '已选卡片达到今日剩余额度',
    );
    return;
  }

  const desired = Math.min(room, pool.length);
  let picks: string[];
  if (mode === 'random') {
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const left = shuffled[i];
      const right = shuffled[j];
      if (left && right) {
        shuffled[i] = right;
        shuffled[j] = left;
      }
    }
    picks = shuffled.slice(0, desired).map((item) => item.card.id);
  } else {
    picks = pool.slice(0, desired).map((item) => item.card.id);
  }

  autoIds.value = picks;
  selected.value = [...manual, ...picks];
}

async function apply(): Promise<void> {
  if (selectedCount.value === 0 || busy.value) return;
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
    autoIds.value = [];
    tab.value = nextInPool ? 'in' : 'out';
    await loadQuota();
  } finally {
    busy.value = false;
  }
}

function piePercent(item: CardWithState): number {
  if (item.state.in_study_pool !== 1) return 0;
  if (item.state.review_count === 0) return 0;
  const dueAt = item.state.due_at;
  if (dueAt === null) return 100;
  const interval = Math.max(1, item.state.last_interval_days) * DAY_MS;
  const remain = dueAt - now.value;
  return Math.max(0, Math.min(100, Math.round((remain / interval) * 100)));
}

type PieKind = 'is-far' | 'is-soon' | 'is-due' | 'is-new';

function pieClass(item: CardWithState): PieKind {
  if (item.state.review_count === 0) return 'is-new';
  const dueAt = item.state.due_at;
  if (dueAt === null) return 'is-far';
  if (dueAt <= now.value) return 'is-due';
  return piePercent(item) >= 50 ? 'is-far' : 'is-soon';
}

function pieStyle(item: CardWithState): Record<string, string> {
  const kind = pieClass(item);
  if (kind === 'is-due' || kind === 'is-new') return {};
  const percent = piePercent(item);
  const color = kind === 'is-far' ? 'var(--ld-success)' : 'var(--ld-warn)';
  return {
    background: `conic-gradient(${color} 0 ${percent}%, var(--ld-panel) ${percent}% 100%)`,
  };
}

onMounted(() => {
  void loadQuota();
});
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
          :disabled="selectedCount === 0 || busy"
          @click="apply"
        >
          {{
            tab === 'out'
              ? `加入学习（${selectedCount}）`
              : `移出学习（${selectedCount}）`
          }}
        </PixelButton>
        <PixelButton size="sm" variant="ghost" @click="emit('close')">
          关闭
        </PixelButton>
      </div>
    </div>

    <div class="pool-quota">
      <span class="pool-quota-main">
        今日新学 <b>{{ quota.used }}</b> / {{ quota.limit }}
      </span>
      <span class="pool-quota-remain">剩余 {{ remaining }} 张</span>
      <span v-if="selectedCount > 0" class="pool-quota-picked">
        已选 {{ selectedCount }}
      </span>
    </div>

    <div v-if="tab === 'out'" class="pool-tools">
      <PixelButton size="sm" variant="ghost" @click="fill('order')">
        顺选
      </PixelButton>
      <PixelButton size="sm" variant="ghost" @click="fill('random')">
        随机
      </PixelButton>
      <span class="pool-tools-hint">按剩余新学额度补位</span>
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
      <div v-for="group in groups" :key="group.key" class="pool-group">
        <div class="pool-group-head">
          <button
            type="button"
            class="pool-group-check"
            :class="{
              'is-checked': groupAllSelected(group),
              'is-partial': groupSomeSelected(group),
            }"
            :aria-label="
              groupAllSelected(group)
                ? `取消选择 ${group.name}`
                : `选择 ${group.name} 全部`
            "
            @click="toggleGroup(group)"
          >
            <PixelIcon
              v-if="groupAllSelected(group)"
              name="check"
              :size="12"
              tone="on-accent"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="pool-group-toggle"
            :aria-expanded="isGroupOpen(group.key)"
            @click="toggleGroupOpen(group.key)"
          >
            <PixelIcon
              class="pool-group-caret"
              :name="isGroupOpen(group.key) ? 'chevron-down' : 'chevron-right'"
              :size="14"
              aria-hidden="true"
            />
            <span class="pool-group-name">{{ group.name }}</span>
            <span class="pool-group-count">{{ group.cards.length }}</span>
          </button>
        </div>

        <div v-show="isGroupOpen(group.key)" class="pool-group-body">
          <label
            v-for="item in group.cards"
            :key="item.card.id"
            class="pool-row"
            :title="`${plainFlashcardText(item.card.front)}\n${plainFlashcardText(item.card.back)}`"
          >
            <input
              type="checkbox"
              :checked="isSelected(item.card.id)"
              @change="toggleCard(item.card.id)"
            />
            <span
              v-if="tab === 'in'"
              class="pool-pie"
              :class="pieClass(item)"
              :style="pieStyle(item)"
              aria-hidden="true"
            />
            <span class="pool-front">{{
              plainFlashcardText(item.card.front)
            }}</span>
            <span class="pool-meta">
              {{
                item.state.in_study_pool === 1
                  ? dueLabelOf(item.state)
                  : '未加入'
              }}
            </span>
          </label>
        </div>
      </div>

      <div v-if="groups.length === 0" class="empty">
        {{
          tab === 'out'
            ? '所有卡片都已加入学习卡池。'
            : '还没有卡片加入学习卡池。'
        }}
      </div>
    </div>

    <div class="pool-hint">
      {{
        selectedOverLimit
          ? '手动选择已超过今日剩余新学额度；加入卡池不占额度，实际学习由复习队列控制。'
          : '加入卡池后，卡片才会进入每日复习队列。'
      }}
    </div>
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

.pool-quota {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin-top: 14px;
  padding: 8px 10px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
}

.pool-quota-main b {
  font-size: var(--ld-fs-section);
  font-variant-numeric: tabular-nums;
  color: var(--ld-accent-deep);
}

.pool-quota-remain {
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.pool-quota-picked {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  color: var(--ld-accent-deep);
}

.pool-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.pool-tools-hint {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.pool-tabs {
  display: flex;
  margin-top: 14px;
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

.pool-group + .pool-group {
  margin-top: 8px;
}

.pool-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 0 2px;
  background-color: var(--ld-bg-alt);
  border-bottom: 1px solid var(--ld-line);
}

.pool-group-check {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-left: 2px;
  padding: 0;
  background-color: transparent;
  border: 2px solid var(--ld-accent-2);
  border-radius: 50%;
  cursor: pointer;
}

.pool-group-check.is-checked,
.pool-group-check.is-partial {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.pool-group-check.is-partial::before {
  content: '';
  width: 8px;
  height: 2px;
  background-color: var(--ld-on-accent);
}

.pool-group-toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: 28px;
  padding: 0 4px;
  background: transparent;
  border: 0;
  text-align: left;
  color: var(--ld-text-soft);
  cursor: pointer;
}

.pool-group-toggle:hover {
  color: var(--ld-ink);
}

.pool-group-caret {
  flex: none;
  background-color: currentColor;
}

.pool-group-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  color: var(--ld-ink);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.pool-group-count {
  flex: none;
  min-width: 20px;
  padding: 0 5px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--ld-muted);
  background-color: var(--ld-panel);
  border: 1px solid var(--ld-line);
  border-radius: 999px;
}

.pool-group-body {
  padding-top: 2px;
}

.pool-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 4px;
  border-bottom: 1px dashed var(--ld-line);
  cursor: pointer;
}

.pool-row input {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  accent-color: var(--ld-accent);
}

.pool-pie {
  flex: none;
  width: 16px;
  height: 16px;
  background-color: var(--ld-panel);
  border: 2px solid var(--ld-success);
  border-radius: 50%;
}

.pool-pie.is-soon {
  border-color: var(--ld-warn);
}

.pool-pie.is-due {
  border-color: var(--ld-danger);
}

.pool-pie.is-new {
  position: relative;
}

.pool-pie.is-new::after {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background-color: var(--ld-success);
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
  line-height: 1.6;
  color: var(--ld-muted);
}
</style>
