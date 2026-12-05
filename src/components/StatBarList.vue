<script setup lang="ts">
export interface StatBarItem {
  key: string | number;
  label: string;
  value: number;
}

const props = withDefaults(
  defineProps<{
    items: StatBarItem[];
    total: number;
    tone?: 'accent' | 'accent-2';
  }>(),
  { tone: 'accent' },
);

function percent(value: number): number {
  if (!props.total) return 0;
  return Math.max(0, Math.min(100, Math.round((value / props.total) * 100)));
}
</script>

<template>
  <div class="stat-bars">
    <div v-for="item in items" :key="item.key" class="stat-bar-row">
      <span class="stat-bar-label">{{ item.label }}</span>
      <div class="stat-bar-track">
        <div
          class="stat-bar-fill"
          :class="`is-${tone}`"
          :style="{ width: `${percent(item.value)}%` }"
        />
      </div>
      <span class="stat-bar-value">{{ item.value }}</span>
    </div>
  </div>
</template>

<style scoped>
.stat-bars {
  display: flex;
  flex-direction: column;
  gap: var(--ld-space-8);
}

.stat-bar-row {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
}

.stat-bar-label {
  flex: 0 0 44px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
}

.stat-bar-track {
  flex: 1;
  height: 10px;
  overflow: hidden;
  background-color: var(--ld-track);
  border: 1px solid var(--ld-line);
}

.stat-bar-fill {
  height: 100%;
}

.stat-bar-fill.is-accent {
  background-color: var(--ld-accent);
}

.stat-bar-fill.is-accent-2 {
  background-color: var(--ld-accent-2);
}

.stat-bar-value {
  flex: 0 0 44px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--ld-muted);
}
</style>
