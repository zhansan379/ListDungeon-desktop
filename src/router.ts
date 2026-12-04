import { createRouter, createWebHashHistory } from 'vue-router';

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/quests' },
    {
      path: '/quests',
      name: 'quests',
      component: () => import('@/pages/QuestPage.vue'),
    },
    {
      path: '/skills',
      name: 'skills',
      component: () => import('@/pages/SkillPage.vue'),
    },
    {
      path: '/skills/favorites',
      name: 'skill-favorites',
      component: () => import('@/pages/FavoritesPage.vue'),
    },
    {
      path: '/skills/builtin',
      name: 'skill-builtin',
      component: () => import('@/pages/BuiltinDecksPage.vue'),
    },
    {
      path: '/review',
      name: 'review',
      component: () => import('@/pages/ReviewPage.vue'),
    },
    {
      path: '/growth',
      name: 'growth',
      component: () => import('@/pages/GrowthPage.vue'),
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/pages/SettingsPage.vue'),
    },
    {
      path: '/focus',
      name: 'focus',
      component: () => import('@/pages/FocusPage.vue'),
    },
    { path: '/:pathMatch(.*)*', redirect: '/quests' },
  ],
});

export default router;
