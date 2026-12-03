import { computed, ref } from 'vue';
import { defineStore } from 'pinia';

/** 冒险任务页与专注页共用同一句，专注页不再单独随机 */
export const MOTTOS = [
  '今天先完成一件小事。',
  '先做五分钟，剩下的会自己动起来。',
  '进度不是速度，是别停下。',
  '一次只专注一个目标。',
  '完成得丑，也比半途而废强。',
  '把大目标拆成今天能做的一步。',
  '现在开始，永远比等会儿早。',
  '不用等状态好，先开始就好。',
  '积累不是加法，是复利。',
  '今天的一小步，是明天的底气。',
  '别和昨天比情绪，和昨天比行动。',
  '能完成的小事，胜过计划中的大事。',
];

export const useMottoStore = defineStore('motto', () => {
  const index = ref(Math.floor(Math.random() * MOTTOS.length));

  const text = computed(() => MOTTOS[index.value] ?? MOTTOS[0]);

  function roll(): void {
    if (MOTTOS.length <= 1) return;
    let next = index.value;
    while (next === index.value) {
      next = Math.floor(Math.random() * MOTTOS.length);
    }
    index.value = next;
  }

  return { index, text, roll };
});
