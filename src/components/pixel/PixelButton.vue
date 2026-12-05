<script setup lang="ts">
import { RouterLink } from 'vue-router';

const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'ghost' | 'danger';
    disabled?: boolean;
    block?: boolean;
    size?: 'sm' | 'md';
    /** 传了就渲染成 RouterLink，保留链接语义（Ctrl/Cmd+点击、右键） */
    to?: string;
  }>(),
  {
    variant: 'primary',
    disabled: false,
    block: false,
    size: 'md',
    to: undefined,
  },
);

const emit = defineEmits<{ click: [] }>();

function handleClick(event: MouseEvent): void {
  if (props.disabled) {
    event.preventDefault();
    return;
  }
  emit('click');
}
</script>

<template>
  <component
    :is="to ? RouterLink : 'button'"
    v-bind="to ? { to } : { type: 'button' }"
    class="pixel-btn"
    :class="[
      `is-${variant}`,
      `is-${size}`,
      { 'is-block': block, 'is-disabled': disabled },
    ]"
    :disabled="to ? undefined : disabled"
    :aria-disabled="to && disabled ? 'true' : undefined"
    @click="handleClick"
  >
    <slot />
  </component>
</template>

<style scoped>
.pixel-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 var(--ld-space-14);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  box-shadow:
    inset -2px -2px 0 var(--ld-btn-shade),
    inset 2px 2px 0 var(--ld-btn-gloss);
  font-family: inherit;
  font-size: var(--ld-fs-body);
  font-weight: 700;
  letter-spacing: 1px;
  color: var(--ld-ink);
  cursor: pointer;
  background-color: var(--ld-panel);
  transition: transform var(--ld-dur-tap) var(--ld-ease-feedback);
}

.pixel-btn.is-sm {
  min-height: 28px;
  padding: 0 var(--ld-space-10);
  font-size: var(--ld-fs-caption);
  letter-spacing: 0;
}

.is-primary {
  background-color: var(--ld-accent);
  color: var(--ld-on-accent);
}

.is-ghost {
  background-color: var(--ld-panel);
  color: var(--ld-ink);
}

.is-danger {
  background-color: var(--ld-danger);
  color: var(--ld-on-danger);
}

.is-block {
  width: 100%;
}

.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.pixel-btn:not(.is-disabled):hover {
  filter: brightness(1.05);
}

.pixel-btn:not(.is-disabled):active {
  transform: scale(0.97);
}
</style>
