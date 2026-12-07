<script setup lang="ts">
import { computed, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { storage } from '@/platform/storage';
import { useFocusStore } from '@/stores/focus';
import { useQuestStore } from '@/stores/quest';
import { formatClock, formatCountdown } from '@/domain/focus';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { useFeatureFlags } from '@/platform/features';

const COLLAPSE_KEY = 'listdungeon.sidebarCollapsed';

const route = useRoute();
const router = useRouter();
const quest = useQuestStore();
const focus = useFocusStore();
const { t } = useI18n();
const { labels } = useUiMode();
const { notesEnabled } = useFeatureFlags();

const { openTasks } = storeToRefs(quest);
const {
  active: focusActive,
  phase: focusPhase,
  elapsedMs,
  remainingMs,
  isFlow,
  overtimeMs,
} = storeToRefs(focus);

const collapsed = ref(storage.get(COLLAPSE_KEY) === '1');

const navItems = computed(() => [
  {
    path: '/quests',
    label: labels.value.questsNav,
    icon: 'quest',
    count: openTasks.value.length,
  },
  ...(notesEnabled.value
    ? [
        {
          path: '/notes',
          label: labels.value.notesNav,
          icon: 'note',
          count: 0,
        },
      ]
    : []),
  {
    path: '/skills',
    label: labels.value.skillsNav,
    icon: 'skill',
    count: 0,
  },
  {
    path: '/town',
    label: labels.value.townNav,
    icon: 'town',
    count: 0,
  },
  {
    path: '/review',
    label: labels.value.reviewNav,
    icon: 'play',
    count: 0,
  },
  {
    path: '/growth',
    label: labels.value.growthNav,
    icon: 'growth',
    count: 0,
  },
  {
    path: '/settings',
    label: labels.value.settingsNav,
    icon: 'settings',
    count: 0,
  },
]);

function isActive(path: string): boolean {
  return route.path === path || route.path.startsWith(`${path}/`);
}

function toggleCollapsed(): void {
  collapsed.value = !collapsed.value;
  storage.set(COLLAPSE_KEY, collapsed.value ? '1' : '0');
}

const focusClock = computed(() => {
  if (isFlow.value) return formatClock(overtimeMs.value);
  if (focusActive.value?.mode === 'countdown') {
    return formatCountdown(remainingMs.value);
  }
  return formatClock(elapsedMs.value);
});

const focusTitle = computed(() =>
  collapsed.value
    ? `${focusActive.value?.taskTitle || t('shell.focusing')} · ${focusClock.value}`
    : undefined,
);

function openFocus(): void {
  void router.push('/focus');
}
</script>

<template>
  <aside class="app-sidebar" :class="{ 'is-collapsed': collapsed }">
    <nav id="sidebar-nav" class="sidebar-nav" :aria-label="t('shell.navLabel')">
      <RouterLink
        v-for="item in navItems"
        :key="item.path"
        :to="item.path"
        class="nav-item"
        :class="{ 'is-active': isActive(item.path) }"
        :aria-current="isActive(item.path) ? 'page' : undefined"
        :title="collapsed ? item.label : undefined"
      >
        <span class="nav-glyph">
          <PixelIcon :name="item.icon" :size="24" aria-hidden="true" />
        </span>
        <span class="nav-label">{{ item.label }}</span>
        <span v-if="item.count" class="nav-count">{{ item.count }}</span>
      </RouterLink>
    </nav>

    <div class="sidebar-foot">
      <button
        type="button"
        class="sidebar-toggle"
        :aria-label="
          collapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')
        "
        :aria-expanded="!collapsed"
        aria-controls="sidebar-nav"
        :title="
          collapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')
        "
        @click="toggleCollapsed"
      >
        <span class="toggle-glyph">
          <PixelIcon name="arrow-left" :size="18" aria-hidden="true" />
        </span>
        <span class="sidebar-toggle-text">{{
          t('shell.collapseSidebar')
        }}</span>
      </button>

      <button
        v-if="focusActive"
        type="button"
        class="focus-pill"
        :title="focusTitle"
        @click="openFocus"
      >
        <span
          class="focus-dot"
          :class="{ 'is-paused': focusActive.segmentStart === null }"
        />
        <span class="focus-pill-text">{{
          focusActive.taskTitle || t('shell.focusing')
        }}</span>
        <span v-if="isFlow || focusPhase === 'break'" class="focus-pill-tag">
          {{ isFlow ? labels.flow : t('shell.break') }}
        </span>
        <span class="focus-pill-time">{{ focusClock }}</span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
/* 图标跟随导航项文字颜色：默认灰、悬停深色、选中奶白。 */
.nav-glyph :deep(.pxi),
.toggle-glyph :deep(.pxi) {
  background-color: currentColor;
}

.focus-pill-tag {
  flex-shrink: 0;
  padding: 0 4px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border-radius: 3px;
}
</style>
