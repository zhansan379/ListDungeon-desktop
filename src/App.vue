<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { RouterView, useRouter } from 'vue-router';
import AppSidebar from '@/components/AppSidebar.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import LevelUpDialog from '@/components/LevelUpDialog.vue';
import { useThemeStore } from '@/stores/theme';
import { useFocusStore } from '@/stores/focus';
import { useQuestStore } from '@/stores/quest';
import { useReviewStore } from '@/stores/review';
import { useSkillStore } from '@/stores/skill';
import { getDatabase } from '@/platform/db';
import {
  initReminderChannel,
  onReminderClick,
  syncReminders,
} from '@/platform/reminder';
import { resetSceneryForLaunch } from '@/platform/scenery';

const theme = useThemeStore();
const focus = useFocusStore();
const quest = useQuestStore();
const review = useReviewStore();
const skill = useSkillStore();
const router = useRouter();

const themeClass = computed(() => theme.themeClass);

const questLevelUp = computed(() => quest.levelUp);
const reviewLevelUp = computed(() => review.levelUp);

async function refreshReminders(): Promise<void> {
  try {
    const db = await getDatabase();
    await syncReminders(db);
  } catch (error) {
    console.warn('[ListDungeon] 提醒同步失败', error);
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState !== 'visible') return;
  focus.syncNow();
  void refreshReminders();
}

let unsubscribeReminder: (() => void) | null = null;

onMounted(() => {
  theme.syncChrome();
  resetSceneryForLaunch();
  initReminderChannel();
  void focus.init();
  void quest.init();
  void skill.loadDecks();
  void refreshReminders();

  unsubscribeReminder = onReminderClick((task) => {
    if (!task.id) return;
    void router.push({ path: '/quests', query: { task: task.id } });
  });
  document.addEventListener('visibilitychange', onVisibilityChange);
});

onUnmounted(() => {
  unsubscribeReminder?.();
  document.removeEventListener('visibilitychange', onVisibilityChange);
});
</script>

<template>
  <div class="app-shell ld-page" :class="themeClass">
    <AppSidebar />
    <main class="app-main">
      <RouterView />
    </main>

    <ConfirmDialog />

    <LevelUpDialog
      :visible="questLevelUp !== null"
      :from="questLevelUp?.from ?? 0"
      :to="questLevelUp?.to ?? 0"
      :source="questLevelUp?.source"
      :theme="theme.theme"
      action-text="继续冒险"
      @close="quest.dismissLevelUp()"
    />
    <LevelUpDialog
      :visible="reviewLevelUp !== null"
      :from="reviewLevelUp?.from ?? 0"
      :to="reviewLevelUp?.to ?? 0"
      :source="reviewLevelUp?.source"
      :theme="theme.theme"
      action-text="继续复习"
      @close="review.dismissLevelUp()"
    />
  </div>
</template>
