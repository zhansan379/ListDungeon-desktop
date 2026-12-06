<script setup lang="ts">
import { ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelInput from '@/components/pixel/PixelInput.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import { useI18n } from '@/i18n';

const { t } = useI18n();

const props = withDefaults(
  defineProps<{
    visible: boolean;
    title: string;
    /** text：名称/标题；number：带上下限的整数 */
    mode?: 'text' | 'number';
    textValue?: string;
    numberValue?: number;
    placeholder?: string;
    confirmText?: string;
    min?: number;
    max?: number;
    unit?: string;
    maxlength?: number;
    /** 允许提交空值（用于「清空后恢复默认」这类设置） */
    allowEmpty?: boolean;
  }>(),
  {
    mode: 'text',
    textValue: '',
    numberValue: 0,
    placeholder: '',
    confirmText: '',
    min: 0,
    max: 999,
    unit: '',
    maxlength: 80,
    allowEmpty: false,
  },
);

const emit = defineEmits<{
  close: [];
  'confirm-text': [value: string];
  'confirm-number': [value: number];
}>();

const draft = ref('');

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return;
    draft.value =
      props.mode === 'number' ? String(props.numberValue) : props.textValue;
  },
  { immediate: true },
);

function confirm(): void {
  if (props.mode === 'text') {
    const value = draft.value.trim();
    if (!value && !props.allowEmpty) return;
    emit('confirm-text', value);
    return;
  }
  const parsed = Number(draft.value);
  const base = Number.isFinite(parsed) ? parsed : props.numberValue;
  const clamped = Math.min(props.max, Math.max(props.min, Math.round(base)));
  emit('confirm-number', clamped);
}
</script>

<template>
  <PixelModal :visible="visible" :title="title" @close="emit('close')">
    <input
      v-if="mode === 'text'"
      v-model="draft"
      class="text-input"
      :placeholder="placeholder"
      :aria-label="title"
      autocomplete="off"
      :maxlength="maxlength"
      @keydown.enter.prevent="confirm"
    />

    <template v-else>
      <div class="number-field">
        <div class="number-input">
          <PixelInput
            v-model="draft"
            type="number"
            :maxlength="4"
            @confirm="confirm"
          />
        </div>
        <span v-if="unit" class="number-unit">{{ unit }}</span>
      </div>
      <span class="number-range">{{ min }}–{{ max }}</span>
    </template>

    <div class="dialog-actions">
      <PixelButton variant="ghost" @click="emit('close')">{{
        t('common.cancel')
      }}</PixelButton>
      <PixelButton
        :disabled="mode === 'text' && !allowEmpty && !draft.trim()"
        @click="confirm"
      >
        {{ confirmText || t('common.confirm') }}
      </PixelButton>
    </div>
  </PixelModal>
</template>

<style scoped>
.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--ld-space-8);
  margin-top: var(--ld-space-14);
}

.number-field {
  display: flex;
  align-items: center;
}

.number-input {
  flex: 1;
  min-width: 0;
}

.number-unit {
  flex-shrink: 0;
  margin-left: var(--ld-space-8);
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-muted);
}

.number-range {
  display: block;
  margin-top: 6px;
  font-size: var(--ld-fs-note);
  color: var(--ld-muted);
}
</style>
