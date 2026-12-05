<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
} from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PickerMenu from '@/components/PickerMenu.vue';

export interface SelectMenuOption {
  value: string;
  label: string;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: readonly SelectMenuOption[];
    /** 没有匹配选项时触发器显示的文案 */
    placeholder?: string;
    /** 给读屏用的控件名称 */
    label?: string;
  }>(),
  { placeholder: '', label: '' },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const open = ref(false);
const activeIndex = ref(-1);
const listId = useId();

const selectedIndex = computed(() =>
  props.options.findIndex((option) => option.value === props.modelValue),
);

const selectedLabel = computed(
  () => props.options[selectedIndex.value]?.label ?? props.placeholder,
);

function openMenu(): void {
  if (props.options.length === 0) return;
  open.value = true;
  activeIndex.value = selectedIndex.value >= 0 ? selectedIndex.value : 0;
}

function closeMenu(focusTrigger = false): void {
  open.value = false;
  if (focusTrigger) void nextTick(() => trigger.value?.focus());
}

function toggle(): void {
  if (open.value) closeMenu();
  else openMenu();
}

function choose(index: number): void {
  const option = props.options[index];
  if (!option) return;
  emit('update:modelValue', option.value);
  closeMenu(true);
}

function move(delta: number): void {
  const count = props.options.length;
  if (count === 0) return;
  const start = activeIndex.value < 0 ? selectedIndex.value : activeIndex.value;
  const next =
    start < 0 ? (delta > 0 ? 0 : count - 1) : (start + delta + count) % count;
  activeIndex.value = next;
}

function onTriggerKeydown(event: KeyboardEvent): void {
  if (!open.value) {
    if (
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp' ||
      event.key === 'Enter' ||
      event.key === ' '
    ) {
      event.preventDefault();
      openMenu();
    }
    return;
  }

  // 下拉展开时键盘交互归下拉所有，避免页面级快捷键同时响应。
  event.stopPropagation();

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    move(event.key === 'ArrowDown' ? 1 : -1);
  } else if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    activeIndex.value = event.key === 'Home' ? 0 : props.options.length - 1;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    choose(activeIndex.value);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeMenu();
  } else if (event.key === 'Tab') {
    closeMenu();
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!open.value) return;
  const target = event.target as Node | null;
  if (target && root.value?.contains(target)) return;
  closeMenu();
}

onMounted(() =>
  document.addEventListener('pointerdown', onDocumentPointerDown),
);
onBeforeUnmount(() =>
  document.removeEventListener('pointerdown', onDocumentPointerDown),
);
</script>

<template>
  <div ref="root" class="select-menu">
    <button
      ref="trigger"
      type="button"
      class="select-trigger"
      :class="{ 'is-open': open }"
      role="combobox"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="listId"
      :aria-label="label || undefined"
      @click="toggle"
      @keydown="onTriggerKeydown"
    >
      <span class="select-label">{{ selectedLabel }}</span>
      <PixelIcon
        name="chevron-down"
        :size="14"
        tone="muted"
        aria-hidden="true"
      />
    </button>

    <PickerMenu :open="open">
      <div
        :id="listId"
        class="select-list"
        role="listbox"
        :aria-label="label || undefined"
      >
        <button
          v-for="(option, index) in options"
          :key="option.value"
          type="button"
          class="select-option"
          :class="{
            'is-active': option.value === modelValue,
            'is-highlight': index === activeIndex,
          }"
          role="option"
          :aria-selected="option.value === modelValue"
          @click="choose(index)"
          @mousemove="activeIndex = index"
        >
          <span class="select-option-text">{{ option.label }}</span>
          <PixelIcon
            v-if="option.value === modelValue"
            name="check"
            :size="12"
            tone="accent"
            aria-hidden="true"
          />
        </button>
      </div>
    </PickerMenu>
  </div>
</template>

<style scoped>
.select-menu {
  position: relative;
}

.select-trigger {
  display: flex;
  width: 100%;
  height: 32px;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8);
  padding: 0 var(--ld-space-8);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  outline: none;
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-ink);
  text-align: left;
  cursor: pointer;
}

.select-trigger:hover,
.select-trigger.is-open {
  border-color: var(--ld-accent);
}

.select-trigger:focus-visible {
  border-color: var(--ld-accent);
  outline: 2px solid var(--ld-ink);
  outline-offset: 2px;
}

.select-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 菜单右边缘对齐触发器，内容更长时向左扩展，不会顶出页面右边界。 */
.select-menu :deep(.picker-menu) {
  right: 0;
  left: auto;
  min-width: 100%;
}

.select-list {
  display: flex;
  flex-direction: column;
}

.select-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-10);
  padding: var(--ld-space-8) var(--ld-space-10);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text);
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.select-option.is-highlight {
  background-color: var(--ld-bg-alt);
}

.select-option.is-active {
  color: var(--ld-accent-deep);
  font-weight: 700;
}

.select-option-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
