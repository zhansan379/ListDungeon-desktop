<script setup lang="ts">
import { ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import { fireLevelUpConfetti } from '@/platform/confetti';
import { useI18n } from '@/i18n';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    from: number;
    to: number;
    source?: string;
    actionText?: string;
    theme?: string;
  }>(),
  {
    source: '',
    actionText: '',
    theme: 'default',
  },
);

const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

/** 退场动画期间父组件已经把数值清空，这里冻结最后一次展示的内容。 */
const shownFrom = ref(props.from);
const shownTo = ref(props.to);
const shownSource = ref(props.source);

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return;
    shownFrom.value = props.from;
    shownTo.value = props.to;
    shownSource.value = props.source;
    fireLevelUpConfetti(props.theme);
  },
  { immediate: true },
);
</script>

<template>
  <PixelModal
    :visible="visible"
    :title="t('components.levelUp')"
    @close="emit('close')"
  >
    <div class="levelup">
      <span class="levelup-title">
        <span>Lv.{{ shownFrom }}</span>
        <PixelIcon name="arrow-right" :size="20" aria-hidden="true" />
        <span>Lv.{{ shownTo }}</span>
      </span>
      <span v-if="shownSource" class="levelup-source">{{ shownSource }}</span>
    </div>
    <PixelButton block @click="emit('close')">
      {{ actionText || t('common.continue') }}
    </PixelButton>
  </PixelModal>
</template>
