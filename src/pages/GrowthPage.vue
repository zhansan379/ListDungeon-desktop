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
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const growth = useGrowthStore();
const focusStats = useFocusStatsStore();
const { data, loading, error } = storeToRefs(growth);
const router = useRouter();
const { t } = useI18n();
const { labels, showXp, isAdventure } = useUiMode();
const today = localDate(Date.now(), getTimeZone());

const masteryLabels = computed(() =>
  [0, 1, 2, 3, 4, 5].map((index) => t(`growth.mastery${index}`)),
);

const sourceItems = computed(() => {
  if (!data.value) return [];
  return [
    {
      key: 'task',
      label: t('growth.sourceTask'),
      value: data.value.source.task,
    },
    {
      key: 'review',
      label: t('growth.sourceReview'),
      value: data.value.source.review,
    },
    {
      key: 'focus',
      label: t('growth.sourceFocus'),
      value: data.value.source.focus,
    },
    {
      key: 'other',
      label: t('growth.sourceOther'),
      value: data.value.source.other,
    },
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
    label: masteryLabels.value[index] ?? '',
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
          <div class="page-sub">
            {{
              isAdventure
                ? t('growth.subtitleAdventure')
                : t('growth.subtitlePlain')
            }}
          </div>
        </div>
        <div class="page-header-actions">
          <PixelButton variant="ghost" size="sm" @click="refresh">
            {{ t('growth.refresh') }}
          </PixelButton>
        </div>
      </div>
    </header>

    <div class="page-inner growth-inner">
      <div v-if="loading && !data" class="empty" role="status">
        {{ t('growth.loading') }}
      </div>
      <div v-else-if="error" class="error-box" role="alert">
        <div class="error-text">{{ error }}</div>
        <PixelButton variant="ghost" @click="refresh">
          {{ t('common.retry') }}
        </PixelButton>
      </div>

      <template v-else-if="data">
        <section class="level-panel" :class="{ 'is-plain': !showXp }">
          <div v-if="showXp" class="level-main">
            <div class="level-eyebrow">{{ labels.levelWord }}</div>
            <div class="level-row">
              <span class="level-num">
                {{ t('common.level', { level: data.level.level }) }}
              </span>
              <span class="level-xp">
                {{
                  t('growth.levelXp', {
                    current: data.level.currentLevelXP,
                    need: data.level.needXP,
                  })
                }}
              </span>
            </div>
            <XpProgress :level="data.level" />
            <div class="level-foot">
              <span>
                {{ t('growth.lifetimeXp', { xp: data.level.totalValidXP }) }}
              </span>
              <span class="level-foot-right">
                <span>
                  {{ t('growth.todayXp', { xp: `+${data.today.xpGained}` }) }}
                </span>
                <span v-if="data.streak > 0">
                  {{ t('growth.streak', { days: data.streak }) }}
                </span>
              </span>
            </div>
          </div>
          <div class="level-stats">
            <div class="level-stat">
              <div class="level-stat-num">{{ data.activeDays }}</div>
              <div class="level-stat-label">
                {{ t('growth.statActiveDays') }}
              </div>
            </div>
            <div class="level-stat">
              <div class="level-stat-num">{{ data.bestStreak }}</div>
              <div class="level-stat-label">
                {{ t('growth.statBestStreak') }}
              </div>
            </div>
            <div class="level-stat">
              <div class="level-stat-num">{{ data.totalReviews }}</div>
              <div class="level-stat-label">
                {{ t('growth.statReviews') }}
              </div>
            </div>
            <div class="level-stat">
              <div class="level-stat-num">{{ data.totalTasks }}</div>
              <div class="level-stat-label">{{ t('growth.statTasks') }}</div>
            </div>
          </div>
        </section>

        <section v-if="isNewUser" class="panel growth-start">
          <div>
            <div class="growth-start-title">{{ t('growth.noRecords') }}</div>
            <div class="hint">{{ labels.firstRecord }}</div>
          </div>
          <PixelButton variant="ghost" size="sm" @click="go('/quests')">
            {{ labels.growthCta }}
          </PixelButton>
        </section>

        <div class="growth-columns">
          <div class="growth-col-main">
            <section class="panel">
              <div class="panel-title">
                {{ t('growth.activeCalendar') }}
                <span class="panel-hint">{{ t('growth.last12Months') }}</span>
              </div>
              <ActivityCalendar :days="data.days" :today="today" :months="12" />
            </section>

            <section class="panel">
              <div class="panel-title">
                {{ t('growth.studyRhythm') }}
                <span class="panel-hint">{{ t('growth.last30') }}</span>
              </div>
              <StudyChart v-if="hasStudy" :days="data.study" :today="today" />
              <div v-else class="growth-empty">
                <span>{{ labels.emptyStudyRecords }}</span>
                <PixelButton variant="ghost" size="sm" @click="go('/skills')">
                  {{ labels.goDeckLibrary }}
                </PixelButton>
              </div>
            </section>

            <section class="panel">
              <div class="panel-title">
                {{ t('growth.forgettingCurve') }}
                <span class="panel-hint">
                  {{
                    memoryCurve.sampleCount > 0
                      ? t('growth.basedOn', {
                          count: memoryCurve.sampleCount,
                        })
                      : t('growth.noReviewRecords')
                  }}
                </span>
              </div>
              <MemoryCurveChart
                v-if="memoryCurve.points.length > 0"
                :curve="memoryCurve"
              />
              <div v-else class="growth-empty">
                <span>{{ t('growth.curveEmpty') }}</span>
                <PixelButton variant="ghost" size="sm" @click="go('/review')">
                  {{ t('growth.goReview') }}
                </PixelButton>
              </div>
            </section>
          </div>

          <aside class="growth-col-side">
            <FocusStatsPanel />

            <div class="growth-side-stack">
              <section v-if="showXp" class="panel">
                <div class="panel-title">{{ t('growth.xpSource') }}</div>
                <div v-if="sourceItems.length === 0" class="hint">
                  {{ t('growth.noXpSource') }}
                </div>
                <StatBarList v-else :items="sourceItems" :total="sourceTotal" />
              </section>

              <section class="panel">
                <div class="panel-title">{{ t('growth.mastery') }}</div>
                <div v-if="masteryTotal === 0" class="hint">
                  {{ t('growth.noMastery') }}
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
  align-items: center;
  gap: 16px;
  width: 100%;
  max-width: var(--growth-max);
  margin: 0 auto;
  padding: 14px 28px 12px;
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

/* 普通模式藏起等级与经验，四格统计铺满整行。 */
.level-panel.is-plain {
  padding: 16px 20px;
}

.level-panel.is-plain .level-stats {
  flex: 1 1 auto;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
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
    padding: 12px 20px 10px;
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
