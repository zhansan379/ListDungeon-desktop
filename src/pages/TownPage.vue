<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
} from 'vue';
import { useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { getDatabase } from '@/platform/db';
import { listTownDecks } from '@/data/services/townService';
import { layoutTown, type TownLayout } from '@/domain/town';
import { TownScene, type TownSelection } from '@/town/TownScene';

const router = useRouter();
const { t } = useI18n();
const { labels } = useUiMode();

const layout = ref<TownLayout>({ regions: [], width: 0, depth: 0 });
const selection = ref<TownSelection | null>(null);
const helpOpen = ref(false);
const ready = ref(false);
const error = ref('');
const stageRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const labelRef = ref<HTMLElement | null>(null);
const scene = shallowRef<TownScene | null>(null);

const selectedRegion = computed(() => {
  if (!selection.value) return null;
  return (
    layout.value.regions.find(
      (region) => region.id === selection.value?.regionId,
    ) ?? null
  );
});

const selectedBlock = computed(() => {
  const region = selectedRegion.value;
  const index = selection.value?.blockIndex;
  if (!region || index === null || index === undefined) return null;
  return region.blocks[index] ?? null;
});

const blockTitle = computed(() => {
  if (!selectedBlock.value) return '';
  if (selectedBlock.value.label) return selectedBlock.value.label;
  const index = (selection.value?.blockIndex ?? 0) + 1;
  return t('town.blockFallback', { index });
});

const blockMastery = computed(() =>
  Math.round((selectedBlock.value?.score ?? 0) * 100),
);

function clearSelection(): void {
  scene.value?.select(null);
  selection.value = null;
}

function backToRegion(): void {
  const regionId = selection.value?.regionId;
  if (!regionId) return;
  scene.value?.select({ regionId, blockIndex: null });
  selection.value = { regionId, blockIndex: null };
}

function enter(): void {
  if (!selectedRegion.value) return;
  void router.push({
    path: '/skills',
    query: { deckId: selectedRegion.value.id },
  });
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (helpOpen.value) {
    helpOpen.value = false;
    return;
  }
  if (selection.value) clearSelection();
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  try {
    const db = await getDatabase();
    const decks = await listTownDecks(db, Date.now());
    layout.value = layoutTown(decks);
    ready.value = true;
    if (layout.value.regions.length === 0) return;

    await nextTick();
    const canvas = canvasRef.value;
    const stage = stageRef.value;
    const labels_ = labelRef.value;
    if (!canvas || !stage || !labels_) return;

    const instance = new TownScene({
      canvas,
      container: stage,
      labelLayer: labels_,
      layout: layout.value,
      onSelect: (next) => {
        selection.value = next;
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
  window.removeEventListener('keydown', onKeydown);
  scene.value?.dispose();
  scene.value = null;
});
</script>

<template>
  <div class="town-page">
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

    <aside v-if="selectedBlock" class="town-card" :aria-label="blockTitle">
      <div class="town-card-head">
        <button
          type="button"
          class="town-card-back"
          :aria-label="t('town.back')"
          :title="t('town.back')"
          @click="backToRegion"
        >
          <PixelIcon name="arrow-left" :size="16" aria-hidden="true" />
        </button>
        <span class="town-card-name">{{ blockTitle }}</span>
        <button
          type="button"
          class="town-card-close"
          :aria-label="t('town.close')"
          :title="t('town.close')"
          @click="clearSelection"
        >
          <PixelIcon name="close" :size="14" aria-hidden="true" />
        </button>
      </div>
      <div class="town-card-stats">
        <span>{{
          t('town.blockCards', { count: selectedBlock.cardCount })
        }}</span>
        <span>
          {{
            t('town.learned', {
              learned: selectedBlock.learnedCount,
              total: selectedBlock.cardCount,
            })
          }}
        </span>
        <span>{{ t('town.blockMastery', { percent: blockMastery }) }}</span>
      </div>
    </aside>

    <aside
      v-else-if="selectedRegion"
      class="town-card"
      :aria-label="selectedRegion.name"
    >
      <div class="town-card-head">
        <span class="town-card-name">{{ selectedRegion.name }}</span>
        <button
          type="button"
          class="town-card-close"
          :aria-label="t('town.close')"
          :title="t('town.close')"
          @click="clearSelection"
        >
          <PixelIcon name="close" :size="14" aria-hidden="true" />
        </button>
      </div>
      <div class="town-card-stats">
        <span>
          {{
            t('town.learned', {
              learned: selectedRegion.learnedCount,
              total: selectedRegion.cardCount,
            })
          }}
        </span>
        <span v-if="selectedRegion.dueCount > 0" class="is-due">
          {{ t('town.due', { count: selectedRegion.dueCount }) }}
        </span>
      </div>
      <PixelButton size="sm" block @click="enter">
        {{ t('town.enter') }}
      </PixelButton>
    </aside>

    <div v-else-if="ready && layout.regions.length === 0" class="town-empty">
      <span class="town-empty-text">
        {{ t('town.empty', { deck: labels.deck }) }}
      </span>
      <PixelButton size="sm" variant="ghost" to="/skills">
        {{ t('town.emptyAction') }}
      </PixelButton>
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
.town-page {
  position: relative;
  height: 100%;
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
  top: var(--ld-space-16);
  right: var(--ld-space-16);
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

.town-card {
  position: absolute;
  bottom: var(--ld-space-16);
  left: var(--ld-space-16);
  display: grid;
  gap: var(--ld-space-8);
  width: 264px;
  padding: var(--ld-space-12);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light);
}

.town-card-head {
  display: flex;
  align-items: flex-start;
  gap: var(--ld-space-8);
}

.town-card-name {
  flex: 1;
  min-width: 0;
  font-size: var(--ld-fs-section);
  font-weight: 700;
  line-height: 1.3;
  color: var(--ld-ink);
  overflow-wrap: anywhere;
}

.town-card-back,
.town-card-close {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  color: var(--ld-muted);
  cursor: pointer;
  background: transparent;
  border: 0;
}

.town-card-back:hover,
.town-card-close:hover {
  color: var(--ld-ink);
}

.town-card-back :deep(.pxi),
.town-card-close :deep(.pxi) {
  background-color: currentColor;
}

.town-card-stats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ld-space-8);
  font-size: var(--ld-fs-caption);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.town-card-stats > span + span::before {
  margin-right: var(--ld-space-6);
  color: var(--ld-muted);
  content: '·';
}

.town-card-stats .is-due {
  color: var(--ld-danger);
}

.town-empty {
  position: absolute;
  inset: 0;
  display: grid;
  gap: var(--ld-space-12);
  place-content: center;
  justify-items: center;
}

.town-empty-text {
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
