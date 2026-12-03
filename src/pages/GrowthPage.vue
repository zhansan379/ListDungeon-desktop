<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { storeToRefs } from 'pinia';
import { useRouter } from 'vue-router';
import ActivityCalendar from '@/components/ActivityCalendar.vue';
import FocusStatsPanel from '@/components/growth/FocusStatsPanel.vue';
import MemoryCurveChart from '@/components/growth/MemoryCurveChart.vue';
import StudyChart from '@/components/StudyChart.vue';
import XpProgress from '@/components/XpProgress.vue';
import StatBarList from '@/components/StatBarList.vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import { useGrowthStore } from '@/stores/growth';
import { useFocusStatsStore } from '@/stores/focusStats';
import { buildMemoryCurve } from '@/domain/memoryCurve';
import { localDate } from '@/domain/time';
import { getTimeZone } from '@/platform/device';

const growth = useGrowthStore();
const focusStats = useFocusStatsStore();
const { data, loading, error } = storeToRefs(growth);
const router = useRouter();
const today = localDate(Date.now(), getTimeZone());

const masteryLabels = ['生疏', '初识', '熟悉', '掌握', '精熟', '大成'];

const sourceItems = computed(() => {
  if (!data.value) return [];
  return [
    { key: 'task', label: '任务', value: data.value.source.task },
    { key: 'review', label: '复习', value: data.value.source.review },
    { key: 'focus', label: '专注', value: data.value.source.focus },
    { key: 'other', label: '其他', value: data.value.source.other },
  ].filter((item) => item.value !== 0);
});

const sourceTotal = computed(() =>
  sourceItems.value.reduce((sum, item) => sum + Math.abs(item.value), 0),
);

const masteryTotal = computed(() =>
  (data.value?.mastery ?? []).reduce((sum, value) => sum + value, 0),
);

const masteryItems = computed(() =>
  (data.value?.mastery ?? []).map((value, index) => ({
    key: index,
    label: masteryLabels[index] ?? '',
    value,
  })),
);

const memoryCurve = computed(() =>
  buildMemoryCurve(data.value?.memoryStabilities ?? []),
);

const hasStudy = computed(() =>
  (data.value?.study ?? []).some(
    (day) => day.newCount + day.reviewCount + day.forecastCount > 0,
  ),
);

const isNewUser = computed(
  () =>
    (data.value?.activeDays ?? 0) === 0 &&
    (data.value?.today.taskCount ?? 0) === 0 &&
    (data.value?.today.reviewCount ?? 0) === 0,
);

function go(path: string): void {
  void router.push(path);
}

function refresh(): void {
  void growth.load();
  void focusStats.load();
}

onMounted(() => {
  void growth.load();
  void focusStats.load();
});
</script>

<template>
  <div class="growth-page page-scroll">
    <header class="page-header growth-header">
      <div class="growth-header-inner">
        <div class="page-header-main">
          <div class="page-eyebrow">GROWTH</div>
          <h1 class="page-title">成长</h1>
          <div class="page-sub">累计有效经验、活跃日历与学习节奏</div>
        </div>
        <div class="page-header-actions">
          <PixelButton variant="ghost" size="sm" @click="refresh">
            刷新
          </PixelButton>
        </div>
      </div>
    </header>

    <div class="page-inner growth-inner">
      <div v-if="loading && !data" class="empty" role="status">
        正在整理成长记录…
      </div>
      <div v-else-if="error" class="error-box" role="alert">
        <div class="error-text">{{ error }}</div>
        <PixelButton variant="ghost" @click="refresh">重试</PixelButton>
      </div>

      <template v-else-if="data">
        <section class="level-panel">
          <div class="level-main">
            <div class="level-eyebrow">LEVEL</div>
            <div class="level-row">
              <span class="level-num">Lv.{{ data.level.level }}</span>
              <span class="level-xp">
                {{ data.level.currentLevelXP }} / {{ data.level.needXP }} XP
              </span>
            </div>
            <XpProgress :level="data.level" />
            <div class="level-foot">
              <span>生涯有效经验 {{ data.level.totalValidXP }}</span>
              <span class="level-foot-right">
                <span>今日 +{{ data.today.xpGained }} XP</span>
                <span v-if="data.streak > 0">连续 {{ data.streak }} 天</span>
              </span>
            </div>
          </div>
          <div class="level-stats">
            <div class="level-stat">
              <div class="level-stat-num">{{ data.activeDays }}</div>
              <div class="level-stat-label">活跃天数</div>
            </div>
            <div class="level-stat">
              <div class="level-stat-num">{{ data.bestStreak }}</div>
              <div class="level-stat-label">最长连续</div>
            </div>
            <div class="level-stat">
              <div class="level-stat-num">{{ data.totalReviews }}</div>
              <div class="level-stat-label">累计复习</div>
            </div>
            <div class="level-stat">
              <div class="level-stat-num">{{ data.totalTasks }}</div>
              <div class="level-stat-label">完成任务</div>
            </div>
          </div>
        </section>

        <section v-if="isNewUser" class="panel growth-start">
          <div>
            <div class="growth-start-title">还没有成长记录</div>
            <div class="hint">
              完成第一个任务，或复习第一张卡片，这里就会开始记录。
            </div>
          </div>
          <PixelButton variant="ghost" size="sm" @click="go('/quests')">
            去冒险任务
          </PixelButton>
        </section>

        <div class="growth-columns">
          <div class="growth-col-main">
            <section class="panel">
              <div class="panel-title">
                活跃日历
                <span class="panel-hint">最近 12 个月</span>
              </div>
              <ActivityCalendar :days="data.days" :today="today" :months="12" />
            </section>

            <section class="panel">
              <div class="panel-title">
                学习节奏
                <span class="panel-hint">近 30 天 · 预测 7 天</span>
              </div>
              <StudyChart v-if="hasStudy" :days="data.study" :today="today" />
              <div v-else class="growth-empty">
                <span>还没有卡片学习记录。</span>
                <PixelButton variant="ghost" size="sm" @click="go('/skills')">
                  去技能书
                </PixelButton>
              </div>
            </section>

            <section class="panel">
              <div class="panel-title">
                遗忘曲线
                <span class="panel-hint">
                  {{
                    memoryCurve.sampleCount > 0
                      ? `基于 ${memoryCurve.sampleCount} 张已学卡片`
                      : '还没有复习记录'
                  }}
                </span>
              </div>
              <MemoryCurveChart
                v-if="memoryCurve.points.length > 0"
                :curve="memoryCurve"
              />
              <div v-else class="growth-empty">
                <span>复习几张卡片后，这里会生成你的遗忘曲线。</span>
                <PixelButton variant="ghost" size="sm" @click="go('/review')">
                  去复习
                </PixelButton>
              </div>
            </section>
          </div>

          <aside class="growth-col-side">
            <FocusStatsPanel />

            <div class="growth-side-stack">
              <section class="panel">
                <div class="panel-title">经验来源</div>
                <div v-if="sourceItems.length === 0" class="hint">
                  还没有产生经验。
                </div>
                <StatBarList v-else :items="sourceItems" :total="sourceTotal" />
              </section>

              <section class="panel">
                <div class="panel-title">掌握分布</div>
                <div v-if="masteryTotal === 0" class="hint">
                  还没有复习过的卡片。
                </div>
                <StatBarList
                  v-else
                  :items="masteryItems"
                  :total="masteryTotal"
                  tone="accent-2"
                />
              </section>
            </div>
          </aside>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.growth-page {
  --growth-max: 1280px;
  height: 100%;
}

/* 宽窗口下头部与内容同宽，避免标题贴左、内容居中。 */
.growth-header {
  padding: 0;
}

.growth-header-inner {
  display: flex;
  align-items: flex-end;
  gap: 16px;
  width: 100%;
  max-width: var(--growth-max);
  margin: 0 auto;
  padding: 22px 28px 14px;
}

.growth-inner {
  max-width: var(--growth-max);
}

.level-panel {
  display: flex;
  gap: 24px;
  padding: 20px;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light);
}

.level-main {
  flex: 1;
  min-width: 0;
}

.level-eyebrow {
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

.level-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 4px 0 8px;
}

.level-num {
  font-size: var(--ld-fs-page-title);
  font-weight: 700;
  color: var(--ld-ink);
}

.level-xp {
  font-size: var(--ld-fs-caption);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.level-foot {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 6px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
}

.level-foot-right {
  display: inline-flex;
  gap: 12px;
  font-variant-numeric: tabular-nums;
}

.level-stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  flex: 0 0 260px;
  border: var(--ld-stroke-w) solid var(--ld-stroke);
}

.level-stat {
  padding: 10px 12px;
  background-color: var(--ld-surface);
}

.level-stat-num {
  font-size: var(--ld-fs-number);
  font-weight: 700;
  color: var(--ld-accent-deep);
}

.level-stat-label {
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.panel-hint {
  margin-left: auto;
  font-size: var(--ld-fs-micro);
  font-weight: 400;
  color: var(--ld-muted);
}

.growth-start {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 14px;
}

.growth-start-title {
  margin-bottom: 4px;
  font-size: var(--ld-fs-section);
  font-weight: 700;
  color: var(--ld-ink);
}

.growth-columns {
  display: grid;
  grid-template-columns: minmax(0, 2.1fr) minmax(300px, 1fr);
  gap: 14px;
  align-items: start;
  margin-top: 14px;
}

.growth-col-main,
.growth-col-side {
  display: grid;
  gap: 14px;
  align-content: start;
  min-width: 0;
}

/* 经验来源 + 掌握分布合成一列，单栏时才能和专注统计并排。 */
.growth-side-stack {
  display: grid;
  gap: 14px;
  align-content: start;
  min-width: 0;
}

.growth-columns .panel {
  min-width: 0;
  margin-top: 0;
}

.growth-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0 2px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

@media (max-width: 1180px) {
  .growth-header-inner {
    padding: 18px 20px 12px;
  }
}

@media (max-width: 1099px) {
  .growth-columns {
    grid-template-columns: 1fr;
  }

  /* 单栏时右侧三块放宽会显得很空：专注统计一列，经验来源 + 掌握分布叠另一列。 */
  .growth-col-side {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
}
</style>
