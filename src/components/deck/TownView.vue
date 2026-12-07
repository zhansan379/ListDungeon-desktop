<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { getDatabase } from '@/platform/db';
import { listTownDecks } from '@/data/services/townService';
import { layoutTown, type TownLayout } from '@/domain/town';
import { TownScene } from '@/town/TownScene';

const emit = defineEmits<{ open: [deckId: string] }>();

const { t } = useI18n();
const { labels } = useUiMode();

const layout = ref<TownLayout>({ regions: [], width: 0, depth: 0 });
const helpOpen = ref(false);
const ready = ref(false);
const error = ref('');
const stageRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const labelRef = ref<HTMLElement | null>(null);
const scene = shallowRef<TownScene | null>(null);

onMounted(async () => {
  try {
    const db = await getDatabase();
    const decks = await listTownDecks(db, Date.now());
    layout.value = layoutTown(decks);
    ready.value = true;
    if (layout.value.regions.length === 0) return;

    await nextTick();
    const canvas = canvasRef.value;
    const stage = stageRef.value;
    const labelLayer = labelRef.value;
    if (!canvas || !stage || !labelLayer) return;

    const instance = new TownScene({
      canvas,
      container: stage,
      labelLayer,
      layout: layout.value,
      onSelect: (next) => {
        if (next?.regionId) emit('open', next.regionId);
      },
    });
    scene.value = instance;
    await instance.mount();
  } catch (err) {
    console.error('[town] 城镇加载失败', err);
    error.value = err instanceof Error ? err.message : String(err);
  }
});

onUnmounted(() => {
  scene.value?.dispose();
  scene.value = null;
});
</script>

<template>
  <div class="town-view">
    <div ref="stageRef" class="town-stage">
      <canvas ref="canvasRef" class="town-canvas" />
      <div ref="labelRef" class="town-labels" />
    </div>

    <button
      type="button"
      class="town-help"
      :aria-label="t('town.help')"
      :title="t('town.help')"
      @click="helpOpen = true"
    >
      <PixelIcon name="help" :size="18" aria-hidden="true" />
    </button>

    <div v-if="ready && layout.regions.length === 0" class="town-empty">
      {{ t('town.empty', { deck: labels.deck }) }}
    </div>

    <p v-if="error" class="town-error" role="alert">{{ t('town.error') }}</p>

    <PixelModal
      :visible="helpOpen"
      :title="t('town.helpTitle')"
      size="md"
      @close="helpOpen = false"
    >
      <ul class="town-legend">
        <li>
          <span class="town-legend-mark is-plot" aria-hidden="true" />
          {{ t('town.helpPlot') }}
        </li>
        <li>
          <span class="town-legend-mark is-lit" aria-hidden="true" />
          {{ t('town.helpLit') }}
        </li>
        <li>
          <span class="town-legend-mark is-gray" aria-hidden="true" />
          {{ t('town.helpGray') }}
        </li>
        <li>
          <span class="town-legend-mark is-build" aria-hidden="true" />
          {{ t('town.helpBuild') }}
        </li>
        <li>
          <span class="town-legend-mark is-tall" aria-hidden="true" />
          {{ t('town.helpHeight') }}
        </li>
        <li>
          <span class="town-legend-mark is-park" aria-hidden="true" />
          {{ t('town.helpPark') }}
        </li>
        <li>
          <span class="town-legend-mark is-dust" aria-hidden="true" />
          {{ t('town.helpDust') }}
        </li>
      </ul>
      <p class="town-legend-hint">{{ t('town.helpClick') }}</p>
    </PixelModal>
  </div>
</template>

<style scoped>
.town-view {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.town-stage {
  position: absolute;
  inset: 0;
}

.town-canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.town-labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.town-help {
  position: absolute;
  top: var(--ld-space-12);
  right: var(--ld-space-12);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  color: var(--ld-ink);
  cursor: pointer;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light);
}

.town-help:hover {
  color: var(--ld-accent-deep);
}

.town-help :deep(.pxi) {
  background-color: currentColor;
}

.town-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  font-size: var(--ld-fs-section);
  color: var(--ld-muted);
}

.town-error {
  position: absolute;
  bottom: var(--ld-space-16);
  left: 50%;
  margin: 0;
  padding: var(--ld-space-8) var(--ld-space-14);
  font-size: var(--ld-fs-caption);
  color: var(--ld-on-danger);
  background-color: var(--ld-danger);
  transform: translateX(-50%);
}

.town-legend {
  display: grid;
  gap: var(--ld-space-10);
  margin: 0;
  padding: 0;
  list-style: none;
}

.town-legend li {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
  font-size: var(--ld-fs-body-sm);
  line-height: 1.5;
  color: var(--ld-ink);
}

.town-legend-mark {
  flex: none;
  width: 14px;
  height: 14px;
  border: var(--ld-stroke-w) solid var(--ld-stroke);
}

.town-legend-mark.is-plot {
  background-color: var(--ld-panel);
}

.town-legend-mark.is-lit {
  background-color: #3f7a34;
}

.town-legend-mark.is-gray {
  background-color: #9ba29b;
}

.town-legend-mark.is-build {
  background-color: #8b6f4f;
}

.town-legend-mark.is-tall {
  background: linear-gradient(to top, #8b6f4f 55%, var(--ld-panel) 55%);
}

.town-legend-mark.is-park {
  background-color: #6c9a5a;
}

.town-legend-mark.is-dust {
  background: radial-gradient(
    circle at 50% 35%,
    #b9beb8 45%,
    var(--ld-panel) 70%
  );
}

.town-legend-hint {
  margin: var(--ld-space-12) 0 0;
  padding-top: var(--ld-space-10);
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
  border-top: var(--ld-stroke-w) solid var(--ld-stroke);
}

/* 场景内的区域标牌由 three 的 CSS2D 生成，不在组件作用域内。 */
:global(.town-label) {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  padding: 2px 6px;
  font-family: inherit;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 1px;
  color: #fff;
  white-space: nowrap;
  cursor: pointer;
  background-color: rgba(36, 42, 34, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.16);
  pointer-events: auto;
  transition:
    color var(--ld-dur-tap) var(--ld-ease-feedback),
    background-color var(--ld-dur-tap) var(--ld-ease-feedback);
}

:global(.town-label.is-dense) {
  padding: 1px 4px;
  font-size: var(--ld-fs-micro);
  letter-spacing: 0;
}

:global(.town-label:hover),
:global(.town-label.is-active) {
  color: #ffd36e;
  background-color: rgba(28, 34, 26, 0.88);
}

:global(.town-label:focus-visible) {
  outline: 2px solid #ffd36e;
  outline-offset: 2px;
}
</style>
