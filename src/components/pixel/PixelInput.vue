<script setup lang="ts">
withDefaults(
  defineProps<{
    modelValue: string;
    placeholder?: string;
    maxlength?: number;
    type?: 'text' | 'number' | 'password';
    autofocus?: boolean;
  }>(),
  {
    placeholder: '',
    maxlength: 140,
    type: 'text',
    autofocus: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  confirm: [];
}>();

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value);
}
</script>

<template>
  <input
    class="pixel-input"
    :value="modelValue"
    :type="type"
    :placeholder="placeholder"
    :maxlength="maxlength"
    :autofocus="autofocus"
    @input="onInput"
    @keydown.enter.prevent="emit('confirm')"
  />
</template>

<style scoped>
.pixel-input {
  width: 100%;
  height: 36px;
  padding: 0 var(--ld-space-10);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font-size: var(--ld-fs-body);
  color: var(--ld-ink);
  outline: none;
}

.pixel-input:hover {
  border-color: var(--ld-accent);
}

.pixel-input:focus {
  border-color: var(--ld-accent);
  box-shadow: 0 0 0 2px var(--ld-focus-halo);
}

.pixel-input:focus-visible {
  outline: 2px solid var(--ld-ink);
  outline-offset: 2px;
}
</style>
