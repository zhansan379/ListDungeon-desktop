import { createRouter, createWebHashHistory } from 'vue-router';

const router = createRouter({
  history: createWebHashHistory(),
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition;
    // 站内切换回到顶部；页内滚动容器由页面自己管理。
    return { top: 0 };
  },
  routes: [
    { path: '/', redirect: '/quests' },
    {
      path: '/quests',
      name: 'quests',
      component: () => import('@/pages/QuestPage.vue'),
      meta: { title: '冒险任务' },
    },
    {
      path: '/notes',
      name: 'notes',
      component: () => import('@/pages/NotePage.vue'),
      meta: { title: '便签' },
    },
    {
      path: '/skills',
      name: 'skills',
      component: () => import('@/pages/SkillPage.vue'),
      meta: { title: '技能书' },
    },
    {
      path: '/skills/favorites',
      name: 'skill-favorites',
      component: () => import('@/pages/FavoritesPage.vue'),
      meta: { title: '收藏' },
    },
    {
      path: '/skills/builtin',
      name: 'skill-builtin',
      component: () => import('@/pages/BuiltinDecksPage.vue'),
      meta: { title: '内置题库' },
    },
    {
      path: '/town',
      name: 'town',
      component: () => import('@/pages/TownPage.vue'),
      meta: { title: '城镇' },
    },
    {
      path: '/review',
      name: 'review',
      component: () => import('@/pages/ReviewPage.vue'),
      meta: { title: '闪卡训练' },
    },
    {
      path: '/growth',
      name: 'growth',
      component: () => import('@/pages/GrowthPage.vue'),
      meta: { title: '成长' },
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/pages/SettingsPage.vue'),
      meta: { title: '设置' },
    },
    {
      path: '/focus',
      name: 'focus',
      component: () => import('@/pages/FocusPage.vue'),
      meta: { title: '专注' },
    },
    { path: '/:pathMatch(.*)*', redirect: '/quests' },
  ],
});

export default router;
