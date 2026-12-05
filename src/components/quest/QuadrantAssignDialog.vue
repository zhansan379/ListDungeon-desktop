<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import type { TaskListItem } from '@/data/services/taskService';
import { parseTaskTags } from '@/domain/taskMeta';
import type { Quadrant } from '@/domain/quadrant';
import { useQuestStore } from '@/stores/quest';
import { useI18n } from '@/i18n';

const props = defineProps<{
  visible: boolean;
  quadrant: Quadrant | null;
  tasks: TaskListItem[];
}>();

const emit = defineEmits<{
  close: [];
  assigned: [count: number];
}>();

const { t } = useI18n();
const quest = useQuestStore();
const selectedIds = ref<string[]>([]);
const busy = ref(false);

const quadrantLabel = computed(() =>
  props.quadrant
    ? t(`domain.quadrant${props.quadrant.toUpperCase()}`)
    : t('quest.editor.fieldQuadrant'),
);
const selectedSet = computed(() => new Set(selectedIds.value));
const allSelected = computed(
  () =>
    props.tasks.length > 0 && selectedIds.value.length === props.tasks.length,
);

watch(
  () => [props.visible, props.quadrant] as const,
  ([visible]) => {
    if (visible) selectedIds.value = [];
  },
);

function close(): void {
  if (busy.value) return;
  emit('close');
}

function toggle(taskId: string): void {
  selectedIds.value = selectedIds.value.includes(taskId)
    ? selectedIds.value.filter((id) => id !== taskId)
    : [...selectedIds.value, taskId];
}

function toggleAll(): void {
  selectedIds.value = allSelected.value
    ? []
    : props.tasks.map((task) => task.id);
}

function tagsOf(task: TaskListItem): string[] {
  return parseTaskTags(task.tags).slice(0, 2);
}

async function confirm(): Promise<void> {
  const quadrant = props.quadrant;
  if (!quadrant || selectedIds.value.length === 0 || busy.value) return;
  busy.value = true;
  try {
    const count = await quest.assignTasksToQuadrant(
      [...selectedIds.value],
      quadrant,
    );
    if (count > 0) {
      emit('assigned', count);
      emit('close');
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PixelModal
    :visible="visible"
    :title="t('quest.assign.title', { label: quadrantLabel })"
    @close="close"
  >
    <div class="assign">
      <div class="assign-summary">
        {{ t('quest.assign.summary', { count: tasks.length }) }}
      </div>

      <div class="assign-list">
        <button
          v-for="task in tasks"
          :key="task.id"
          type="button"
          class="assign-row"
          :class="{ 'is-selected': selectedSet.has(task.id) }"
          @click="toggle(task.id)"
        >
          <span class="assign-check">
            <PixelIcon
              v-if="selectedSet.has(task.id)"
              name="check"
              :size="10"
              aria-hidden="true"
            />
          </span>
          <span class="assign-body">
            <span class="assign-title">{{ task.title }}</span>
            <span v-if="tagsOf(task).length" class="assign-tags">
              <span v-for="tag in tagsOf(task)" :key="tag">{{ tag }}</span>
            </span>
          </span>
        </button>

        <div v-if="tasks.length === 0" class="assign-empty">
          {{ t('quest.assign.empty') }}
        </div>
      </div>

      <div class="assign-foot">
        <button type="button" class="assign-all" @click="toggleAll">
          {{
            allSelected
              ? t('quest.assign.clearAll')
              : t('quest.assign.selectAll')
          }}
        </button>
        <PixelButton
          size="sm"
          :disabled="selectedIds.length === 0 || busy"
          @click="confirm"
        >
          {{
            busy
              ? t('quest.assign.adding')
              : t('quest.assign.addCount', { count: selectedIds.length })
          }}
        </PixelButton>
      </div>
    </div>
  </PixelModal>
</template>

<style scoped>
.assign {
  display: flex;
  flex-direction: column;
  gap: var(--ld-space-8);
}

.assign-summary {
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.assign-list {
  display: flex;
  flex-direction: column;
  max-height: 300px;
  overflow-y: auto;
  border: 1px solid var(--ld-line);
}

.assign-row {
  display: flex;
  align-items: flex-start;
  gap: var(--ld-space-8);
  padding: var(--ld-space-8);
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--ld-line);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.assign-row:last-child {
  border-bottom: none;
}

.assign-row:hover {
  background-color: var(--ld-bg-alt);
}

.assign-row.is-selected {
  background-color: var(--ld-accent-soft);
}

.assign-check {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-top: 1px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: 3px;
  color: var(--ld-on-accent);
}

.assign-row.is-selected .assign-check {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.assign-check :deep(.pxi) {
  background-color: currentColor;
}

.assign-body {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.assign-title {
  font-size: var(--ld-fs-body-sm);
  line-height: 1.35;
  color: var(--ld-ink);
  word-break: break-word;
}

.assign-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
}

.assign-tags span {
  padding: 0 4px;
  font-size: var(--ld-fs-micro);
  line-height: 1.5;
  color: var(--ld-text-soft);
  background-color: var(--ld-bg-alt);
  border-radius: 3px;
}

.assign-empty {
  padding: var(--ld-space-22) var(--ld-space-8);
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
  text-align: center;
}

.assign-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8);
}

.assign-all {
  padding: 0;
  background: transparent;
  border: 0;
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-accent-deep);
  text-decoration: underline;
  cursor: pointer;
}
</style>
