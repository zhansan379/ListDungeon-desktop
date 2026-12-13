<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useDialogFocus } from '@/composables/useDialogFocus';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useI18n } from '@/i18n';

const { t } = useI18n();

const props = withDefaults(
  defineProps<{
    visible: boolean;
    title: string;
    /** 确认类弹窗可以隐藏右上角关闭按钮 */
    closeable?: boolean;
    /** 叠在其他弹窗之上时提高层级（如全局确认框） */
    zIndex?: number;
    /** 表单类弹窗使用更宽的版心 */
    size?: 'md' | 'lg' | 'xl' | '2xl';
  }>(),
  { closeable: true, zIndex: 100, size: 'md' },
);

const emit = defineEmits<{ close: [] }>();

const box = ref<HTMLElement | null>(null);
useDialogFocus(
  computed(() => props.visible),
  box,
  () => emit('close'),
);

/** 退场动画期间保持挂载，播完再卸载 */
const closing = ref(false);
let closeTimer: ReturnType<typeof setTimeout> | undefined;

watch(
  () => props.visible,
  (visible, wasVisible) => {
    if (visible) {
      closing.value = false;
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = undefined;
      }
      return;
    }
    if (wasVisible !== true) return;
    closing.value = true;
    closeTimer = setTimeout(() => {
      closeTimer = undefined;
      closing.value = false;
    }, 180);
  },
);

onUnmounted(() => {
  if (closeTimer) clearTimeout(closeTimer);
});
</script>

<template>
  <!-- 挂到 body：弹窗常从带 transform/overflow 的容器里打开（便签浮层、拖拽卡片等），
       留在原地会以祖先为包含块被裁剪，遮罩也铺不满窗口。 -->
  <Teleport to="body">
    <div
      v-if="visible || closing"
      class="mask"
      :class="{ 'is-closing': closing }"
      :style="{ zIndex }"
      :aria-hidden="closing ? 'true' : undefined"
      @click="emit('close')"
    >
      <div
        ref="box"
        class="modal"
        :class="[`is-${size}`, { 'is-closing': closing }]"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        @click.stop
      >
        <div class="head">
          <span class="title">{{ title }}</span>
          <button
            v-if="closeable"
            type="button"
            class="close"
            :aria-label="t('common.close')"
            @click="emit('close')"
          >
            <PixelIcon name="close" :size="16" tone="muted" />
          </button>
        </div>
        <div class="body">
          <slot />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
  display: flex;
  align-items: safe center;
  justify-content: center;
  padding: var(--ld-space-24);
  overflow-y: auto;
  overscroll-behavior: contain;
  background-color: var(--ld-mask);
  animation: ld-mask-in 0.16s ease-out both;
}

.mask.is-closing {
  animation: ld-mask-out 0.18s ease-in both;
}

.modal {
  width: 100%;
  max-width: 360px;
  padding: var(--ld-space-16);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light);
  animation: ld-modal-in 0.22s var(--ld-ease-arrive) both;
}

.modal.is-lg {
  max-width: 560px;
}

/* 比 lg 宽 50%，给录音列表这类内容留出空间 */
.modal.is-2xl {
  max-width: 840px;
}

.modal.is-xl {
  width: calc(100vw - 48px);
  max-width: 1600px;
  height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
}

.modal.is-closing {
  animation: ld-modal-out 0.18s ease-in both;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: var(--ld-space-10);
  border-bottom: var(--ld-stroke-w) solid var(--ld-stroke);
}

.title {
  font-size: var(--ld-fs-bar-title);
  font-weight: 700;
  color: var(--ld-ink);
}

.close {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 4px;
  font-family: inherit;
  font-size: var(--ld-fs-icon);
  line-height: 1;
  color: var(--ld-muted);
  background: transparent;
  border: 0;
  cursor: pointer;
}

.theme-paper .close {
  width: 26px;
  height: 26px;
  padding: 0;
}

.body {
  padding-top: var(--ld-space-12);
}

.modal.is-lg .body {
  max-height: min(70vh, 620px);
  overflow-y: auto;
}

.modal.is-2xl .body {
  max-height: min(80vh, 900px);
  overflow-y: auto;
}

.modal.is-xl .body {
  display: flex;
  flex: 1;
  min-height: 0;
  max-height: none;
  overflow: hidden;
}

@keyframes ld-mask-in {
  from {
    opacity: 0;
  }
}

@keyframes ld-mask-out {
  to {
    opacity: 0;
  }
}

/* 整块从上方落下，不做缩放，避免像素描边在动画里发虚 */
@keyframes ld-modal-in {
  from {
    opacity: 0;
    transform: translateY(-8px);
  }
}

@keyframes ld-modal-out {
  to {
    opacity: 0;
    transform: translateY(-6px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .mask,
  .modal,
  .mask.is-closing,
  .modal.is-closing {
    animation: none;
  }
}
</style>
