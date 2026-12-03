<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { usePaneResize } from '@/composables/usePaneResize';

const props = defineProps<{
  /** 两栏共同的父容器，用来算可用宽度 */
  container: () => HTMLElement | null;
  /** 宽度偏好写入的存储键 */
  storageKey: string;
  /** 首次使用时的宽度；给函数可以跟随窗口比例 */
  defaultWidth: number | (() => number);
  minWidth: number;
  maxWidth: number;
  /** 另一侧至少保留的宽度 */
  reservedWidth: number;
  /** 无障碍名称，例如「调整任务详情宽度」 */
  label: string;
  /** aria-controls 指向的面板 id */
  controls: string;
  /** 方向键步长，Shift 时三倍 */
  step?: number;
}>();

const emit = defineEmits<{ 'update:width': [width: number] }>();

const {
  width,
  maxWidth,
  minWidth,
  resizing,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onKeydown,
  reset,
} = usePaneResize({
  container: props.container,
  storageKey: props.storageKey,
  defaultWidth: () =>
    typeof props.defaultWidth === 'function'
      ? props.defaultWidth()
      : props.defaultWidth,
  minWidth: props.minWidth,
  maxWidth: props.maxWidth,
  reservedWidth: props.reservedWidth,
  step: props.step,
});

watch(width, (value) => emit('update:width', value), { flush: 'post' });

onMounted(() => emit('update:width', width.value));
</script>

<template>
  <div
    class="detail-resizer"
    :class="{ 'is-active': resizing }"
    role="separator"
    aria-orientation="vertical"
    :aria-label="label"
    :aria-controls="controls"
    :aria-valuemin="minWidth"
    :aria-valuemax="maxWidth"
    :aria-valuenow="width"
    tabindex="0"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
    @lostpointercapture="onLostPointerCapture"
    @keydown="onKeydown"
    @dblclick.prevent="reset"
  />
</template>

<style scoped>
.detail-resizer {
  position: relative;
  flex: 0 0 9px;
  width: 9px;
  min-height: 0;
  background: transparent;
  cursor: col-resize;
  touch-action: none;
}

.detail-resizer::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: var(--ld-stroke-w);
  transform: translateX(-50%);
  background-color: var(--ld-stroke);
  transition: background-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.detail-resizer:hover::before,
.detail-resizer:focus-visible::before,
.detail-resizer.is-active::before {
  width: 4px;
  background-color: var(--ld-accent);
}

.detail-resizer:focus-visible {
  outline-offset: -1px;
}
</style>
