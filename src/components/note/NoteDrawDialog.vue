<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import { useI18n } from '@/i18n';

const props = defineProps<{ visible: boolean; background?: string | null }>();

const emit = defineEmits<{
  close: [];
  insert: [dataUrl: string];
}>();

const { t } = useI18n();

type DrawTool = 'pen' | 'line' | 'rect' | 'ellipse' | 'arrow' | 'text';
type Tool = DrawTool | 'select' | 'eraser';
type ResizeHandle = 'n' | 's' | 'w' | 'e' | 'nw' | 'ne' | 'sw' | 'se';

interface Point {
  x: number;
  y: number;
}

interface DrawObject {
  id: number;
  tool: DrawTool;
  color: string;
  width: number;
  points: Point[];
  text?: string;
  fontSize?: number;
  boxWidth?: number;
  lines?: string[];
  lineHeight?: number;
  textWidth?: number;
  textHeight?: number;
}

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

let canvasWidth = 960;
let canvasHeight = 540;
const CROP_PADDING = 12;
const BACKGROUND_MARGIN = 24;
const MAX_HISTORY = 40;
const TEXT_BOX_WIDTH = 260;
const COLORS = [
  '#3b3a36',
  '#8a8575',
  '#b96a5b',
  '#c98f4e',
  '#b59a35',
  '#4f8a6f',
  '#5b7fa6',
  '#7d6aa8',
];
const WIDTHS = [2, 4, 6];
/** 橡皮直径，dot 只是按钮里圆点的大小 */
const ERASER_SIZES = [
  { size: 14, dot: 7 },
  { size: 28, dot: 13 },
  { size: 44, dot: 20 },
];
/** 命中缩放手柄的半径（画布坐标） */
const HANDLE_HIT = 9;
/** 文本框缩放到的最小宽度 */
const MIN_TEXT_BOX = 56;

const tools: Array<{ id: Tool; icon: string; labelKey: string }> = [
  { id: 'pen', icon: 'pen', labelKey: 'note.toolPen' },
  { id: 'line', icon: 'line', labelKey: 'note.toolLine' },
  { id: 'rect', icon: 'rect', labelKey: 'note.toolRect' },
  { id: 'ellipse', icon: 'ellipse', labelKey: 'note.toolEllipse' },
  { id: 'arrow', icon: 'arrow', labelKey: 'note.toolArrow' },
  { id: 'text', icon: 'text', labelKey: 'note.toolText' },
  { id: 'select', icon: 'select', labelKey: 'note.toolSelect' },
  { id: 'eraser', icon: 'eraser', labelKey: 'note.toolEraser' },
];

const canvasEl = ref<HTMLCanvasElement | null>(null);
const objects = ref<DrawObject[]>([]);
const selectedIds = ref<Set<number>>(new Set());
const tool = ref<Tool>('pen');
const color = ref(COLORS[0] as string);
const strokeWidth = ref(3);
const eraserSize = ref(ERASER_SIZES[1]!.size);
const hoverPoint = ref<Point | null>(null);
const undoStack = ref<DrawObject[][]>([]);
const redoStack = ref<DrawObject[][]>([]);
const marquee = ref<Bounds | null>(null);
const textEditor = ref<{
  x: number;
  y: number;
  objectId?: number;
  fontSize: number;
  boxWidth: number;
  color: string;
} | null>(null);
const textDraft = ref('');
const textAreaEl = ref<HTMLTextAreaElement | null>(null);
const hasBackground = ref(false);

let baseImage: HTMLImageElement | null = null;
let baseRect: Bounds | null = null;
let backgroundToken = 0;

const textEditorStyle = computed(() => {
  const editor = textEditor.value;
  if (!editor) return undefined;
  const canvasDisplayWidth =
    canvasEl.value?.getBoundingClientRect().width || canvasWidth;
  const scale = canvasDisplayWidth / canvasWidth;
  return {
    left: `${(editor.x / canvasWidth) * 100}%`,
    top: `${(editor.y / canvasHeight) * 100}%`,
    width: `${(editor.boxWidth / canvasWidth) * 100}%`,
    fontSize: `${editor.fontSize * scale}px`,
    lineHeight: `${Math.round(editor.fontSize * 1.35) * scale}px`,
    color: editor.color,
  };
});

const isEmpty = computed(() => objects.value.length === 0);
const hasSelection = computed(() => selectedIds.value.size > 0);
const canUndo = computed(() => undoStack.value.length > 0);
const canRedo = computed(() => redoStack.value.length > 0);
const canInsert = computed(
  () =>
    hasBackground.value ||
    !isEmpty.value ||
    Boolean(textEditor.value && textDraft.value.trim().length > 0),
);

let dpr = 1;
let nextId = 1;
let activePointer: number | null = null;
let dragMode:
  'draw' | 'erase' | 'marquee' | 'move' | 'resize' | 'scale' | null = null;
let liveObject: DrawObject | null = null;
let dragStart: Point | null = null;
let marqueeStart: Point | null = null;
let moveOrigins = new Map<number, Point[]>();
let resizeState: {
  objectId: number;
  handle: ResizeHandle;
  box: Bounds;
  fontSize: number;
  boxWidth: number;
} | null = null;
let scaleState: {
  handle: ResizeHandle;
  box: Bounds;
  entries: Array<{
    id: number;
    points: Point[];
    width: number;
    fontSize?: number;
    boxWidth?: number;
  }>;
} | null = null;

function cloneObjects(source: DrawObject[] = objects.value): DrawObject[] {
  return source.map((item) => ({
    ...item,
    points: item.points.map((point) => ({ ...point })),
    lines: item.lines ? [...item.lines] : undefined,
  }));
}

function snapshot(): void {
  undoStack.value.push(cloneObjects());
  if (undoStack.value.length > MAX_HISTORY) undoStack.value.shift();
  redoStack.value = [];
}

function undo(): void {
  const previous = undoStack.value.pop();
  if (!previous) return;
  redoStack.value.push(cloneObjects());
  objects.value = previous;
  selectedIds.value = new Set();
  liveObject = null;
  redraw();
}

function redo(): void {
  const next = redoStack.value.pop();
  if (!next) return;
  undoStack.value.push(cloneObjects());
  objects.value = next;
  selectedIds.value = new Set();
  liveObject = null;
  redraw();
}

let measureContext: CanvasRenderingContext2D | null = null;

function textFont(fontSize: number): string {
  return `${fontSize}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
}

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext) return measureContext;
  const canvas = document.createElement('canvas');
  measureContext = canvas.getContext('2d');
  return measureContext;
}

function textFontSize(width: number): number {
  return 14 + width * 2;
}

function wrapTextLines(
  text: string,
  maxWidth: number,
  fontSize: number,
): string[] {
  const ctx = getMeasureContext();
  if (!ctx) return text.split('\n');
  ctx.save();
  ctx.font = textFont(fontSize);
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (!paragraph) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const char of paragraph) {
      const next = line + char;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = char;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  ctx.restore();
  return lines;
}

function measureTextObject(object: DrawObject): void {
  const fontSize = object.fontSize ?? 20;
  const boxWidth = object.boxWidth ?? TEXT_BOX_WIDTH;
  const lines = wrapTextLines(object.text ?? '', boxWidth, fontSize);
  const ctx = getMeasureContext();
  let textWidth = 0;
  if (ctx) {
    ctx.save();
    ctx.font = textFont(fontSize);
    for (const line of lines) {
      textWidth = Math.max(textWidth, ctx.measureText(line).width);
    }
    ctx.restore();
  }
  const lineHeight = Math.round(fontSize * 1.35);
  object.lines = lines;
  object.lineHeight = lineHeight;
  object.textWidth = Math.min(boxWidth, textWidth);
  object.textHeight = Math.max(lineHeight, lines.length * lineHeight);
}

function setupCanvas(): void {
  const canvas = canvasEl.value;
  if (!canvas) return;
  const previousWidth = canvasWidth;
  const previousHeight = canvasHeight;
  const wrap = canvas.parentElement;
  if (wrap && wrap.clientWidth > 0 && wrap.clientHeight > 0) {
    canvasWidth = Math.round(wrap.clientWidth);
    canvasHeight = Math.round(wrap.clientHeight);
  }
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(canvasWidth * dpr);
  canvas.height = Math.round(canvasHeight * dpr);
  if (canvasWidth !== previousWidth || canvasHeight !== previousHeight) {
    refitBackground();
  }
  redraw();
}

function clearBackground(): void {
  backgroundToken += 1;
  baseImage = null;
  baseRect = null;
  hasBackground.value = false;
}

function computeBaseRect(image: HTMLImageElement): Bounds {
  const availWidth = Math.max(1, canvasWidth - BACKGROUND_MARGIN * 2);
  const availHeight = Math.max(1, canvasHeight - BACKGROUND_MARGIN * 2);
  const scale = Math.min(
    availWidth / image.naturalWidth,
    availHeight / image.naturalHeight,
  );
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  return {
    x: (canvasWidth - width) / 2,
    y: (canvasHeight - height) / 2,
    width,
    height,
  };
}

function refitBackground(): void {
  if (!baseImage || !baseRect) return;
  const prev = baseRect;
  const next = computeBaseRect(baseImage);
  const scale = prev.width > 0 ? next.width / prev.width : 1;
  baseRect = next;
  if (
    scale === 1 &&
    prev.x === next.x &&
    prev.y === next.y &&
    prev.width === next.width &&
    prev.height === next.height
  ) {
    return;
  }
  for (const object of objects.value) {
    for (const point of object.points) {
      point.x = next.x + (point.x - prev.x) * scale;
      point.y = next.y + (point.y - prev.y) * scale;
    }
    object.width *= scale;
    if (object.tool === 'text') {
      object.fontSize = (object.fontSize ?? 20) * scale;
      object.boxWidth = (object.boxWidth ?? TEXT_BOX_WIDTH) * scale;
      measureTextObject(object);
    }
  }
  // 坐标空间变了，旧的撤销记录会回到错误位置。
  undoStack.value = [];
  redoStack.value = [];
  selectedIds.value = new Set();
  marquee.value = null;
  textEditor.value = null;
  textDraft.value = '';
}

function loadBackground(src: string): void {
  const token = ++backgroundToken;
  const image = new Image();
  image.onload = () => {
    if (token !== backgroundToken) return;
    if (!image.naturalWidth || !image.naturalHeight) return;
    baseImage = image;
    baseRect = computeBaseRect(image);
    hasBackground.value = true;
    redraw();
  };
  image.src = src;
}

function mergeBounds(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

function getPoint(event: { clientX: number; clientY: number }): Point {
  const canvas = canvasEl.value;
  if (!canvas) return { x: 0, y: 0 };
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * canvasWidth;
  const y = ((event.clientY - rect.top) / rect.height) * canvasHeight;
  return {
    x: Math.max(0, Math.min(canvasWidth, x)),
    y: Math.max(0, Math.min(canvasHeight, y)),
  };
}

function normalizeBounds(a: Point, b: Point): Bounds {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  width: number,
): void {
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const head = Math.max(10, width * 3);
  for (const offset of [Math.PI / 6, -Math.PI / 6]) {
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(
      to.x - Math.cos(angle + offset) * head,
      to.y - Math.sin(angle + offset) * head,
    );
    ctx.stroke();
  }
}

function renderObject(ctx: CanvasRenderingContext2D, object: DrawObject): void {
  ctx.save();
  ctx.strokeStyle = object.color;
  ctx.fillStyle = object.color;
  ctx.lineWidth = object.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const first = object.points[0];
  const last = object.points[object.points.length - 1];
  if (!first || !last) {
    ctx.restore();
    return;
  }

  if (object.tool === 'text') {
    if (!object.lines) measureTextObject(object);
    ctx.font = textFont(object.fontSize ?? 20);
    ctx.textBaseline = 'top';
    const lineHeight =
      object.lineHeight ?? Math.round((object.fontSize ?? 20) * 1.35);
    const origin = object.points[0]!;
    for (let i = 0; i < (object.lines?.length ?? 0); i += 1) {
      ctx.fillText(object.lines![i]!, origin.x, origin.y + i * lineHeight);
    }
    ctx.restore();
    return;
  }

  if (object.tool === 'pen') {
    if (object.points.length === 1) {
      ctx.beginPath();
      ctx.arc(first.x, first.y, object.width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < object.points.length; i += 1) {
        ctx.lineTo(object.points[i]!.x, object.points[i]!.y);
      }
      ctx.stroke();
    }
  } else if (object.tool === 'line') {
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  } else if (object.tool === 'arrow') {
    drawArrow(ctx, first, last, object.width);
  } else if (object.tool === 'rect') {
    const box = normalizeBounds(first, last);
    ctx.strokeRect(box.x, box.y, box.width, box.height);
  } else {
    const box = normalizeBounds(first, last);
    ctx.beginPath();
    ctx.ellipse(
      box.x + box.width / 2,
      box.y + box.height / 2,
      Math.max(box.width / 2, 1),
      Math.max(box.height / 2, 1),
      0,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
  }
  ctx.restore();
}

function objectBounds(object: DrawObject): Bounds {
  if (object.tool === 'text') {
    if (object.textWidth === undefined || !object.lines) {
      measureTextObject(object);
    }
    const origin = object.points[0] ?? { x: 0, y: 0 };
    return {
      x: origin.x - 2,
      y: origin.y - 2,
      width: (object.textWidth ?? 0) + 4,
      height: (object.textHeight ?? 0) + 4,
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of object.points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const pad = object.width / 2 + 2;
  return {
    x: minX - pad,
    y: minY - pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  };
}

function unionBounds(list: DrawObject[]): Bounds | null {
  if (list.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const object of list) {
    const box = objectBounds(object);
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(
    0,
    Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq),
  );
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/** 文字对象实际占用的换行框：宽度是排版宽度，高度由行数决定。 */
function textBoxRect(object: DrawObject): Bounds {
  if (object.textHeight === undefined || !object.lines) {
    measureTextObject(object);
  }
  const origin = object.points[0] ?? { x: 0, y: 0 };
  return {
    x: origin.x,
    y: origin.y,
    width: object.boxWidth ?? TEXT_BOX_WIDTH,
    height: object.textHeight ?? 0,
  };
}

function textResizeHandles(
  object: DrawObject,
): Array<{ handle: ResizeHandle; point: Point }> {
  const box = textBoxRect(object);
  const centerY = box.y + box.height / 2;
  return [
    { handle: 'nw', point: { x: box.x, y: box.y } },
    { handle: 'ne', point: { x: box.x + box.width, y: box.y } },
    { handle: 'sw', point: { x: box.x, y: box.y + box.height } },
    { handle: 'se', point: { x: box.x + box.width, y: box.y + box.height } },
    { handle: 'w', point: { x: box.x, y: centerY } },
    { handle: 'e', point: { x: box.x + box.width, y: centerY } },
  ];
}

function hitResizeHandle(
  point: Point,
  object: DrawObject,
): ResizeHandle | null {
  return hitHandleAt(point, textResizeHandles(object));
}

/** 圈选任意内容时，统一按外接框给 8 个缩放手柄。 */
function scaleHandles(
  box: Bounds,
): Array<{ handle: ResizeHandle; point: Point }> {
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const handles: Array<{ handle: ResizeHandle; point: Point }> = [
    { handle: 'nw', point: { x: box.x, y: box.y } },
    { handle: 'ne', point: { x: box.x + box.width, y: box.y } },
    { handle: 'sw', point: { x: box.x, y: box.y + box.height } },
    { handle: 'se', point: { x: box.x + box.width, y: box.y + box.height } },
  ];
  // 太扁或太窄的选区没有对应方向的缩放意义，省掉那两个手柄。
  if (box.width >= 8) {
    handles.push(
      { handle: 'w', point: { x: box.x, y: centerY } },
      { handle: 'e', point: { x: box.x + box.width, y: centerY } },
    );
  }
  if (box.height >= 8) {
    handles.push(
      { handle: 'n', point: { x: centerX, y: box.y } },
      { handle: 's', point: { x: centerX, y: box.y + box.height } },
    );
  }
  return handles;
}

function hitHandleAt(
  point: Point,
  handles: Array<{ handle: ResizeHandle; point: Point }>,
): ResizeHandle | null {
  for (const item of handles) {
    if (
      Math.hypot(point.x - item.point.x, point.y - item.point.y) <= HANDLE_HIT
    )
      return item.handle;
  }
  return null;
}

/** 单行文字对象选中后，拖左右边框也能直接改宽度。 */
function hitBoxBorder(point: Point, object: DrawObject): ResizeHandle | null {
  const box = textBoxRect(object);
  if (point.y < box.y - HANDLE_HIT) return null;
  if (point.y > box.y + box.height + HANDLE_HIT) return null;
  if (Math.abs(point.x - box.x) <= HANDLE_HIT) return 'w';
  if (Math.abs(point.x - (box.x + box.width)) <= HANDLE_HIT) return 'e';
  return null;
}

function circleHitsBounds(center: Point, radius: number, box: Bounds): boolean {
  const nearestX = Math.max(box.x, Math.min(center.x, box.x + box.width));
  const nearestY = Math.max(box.y, Math.min(center.y, box.y + box.height));
  return Math.hypot(center.x - nearestX, center.y - nearestY) <= radius;
}

function pointInBounds(point: Point, box: Bounds, pad = 0): boolean {
  return (
    point.x >= box.x - pad &&
    point.x <= box.x + box.width + pad &&
    point.y >= box.y - pad &&
    point.y <= box.y + box.height + pad
  );
}

function hitObject(point: Point, mode: 'stroke' | 'bounds'): DrawObject | null {
  for (let index = objects.value.length - 1; index >= 0; index -= 1) {
    const object = objects.value[index]!;
    const box = objectBounds(object);
    if (!pointInBounds(point, box, 4)) continue;
    if (mode === 'bounds' || object.tool === 'text') return object;

    const threshold = Math.max(8, object.width / 2 + 4);
    const first = object.points[0];
    const last = object.points[object.points.length - 1];
    if (!first || !last) continue;

    if (object.tool === 'pen') {
      for (let i = 1; i < object.points.length; i += 1) {
        if (
          distanceToSegment(point, object.points[i - 1]!, object.points[i]!) <=
          threshold
        ) {
          return object;
        }
      }
    } else if (object.tool === 'line' || object.tool === 'arrow') {
      if (distanceToSegment(point, first, last) <= threshold) return object;
    } else if (object.tool === 'rect') {
      const left = { x: box.x, y: box.y };
      const topRight = { x: box.x + box.width, y: box.y };
      const bottomRight = { x: box.x + box.width, y: box.y + box.height };
      const bottomLeft = { x: box.x, y: box.y + box.height };
      if (
        distanceToSegment(point, left, topRight) <= threshold ||
        distanceToSegment(point, topRight, bottomRight) <= threshold ||
        distanceToSegment(point, bottomRight, bottomLeft) <= threshold ||
        distanceToSegment(point, bottomLeft, left) <= threshold
      ) {
        return object;
      }
    } else {
      const center = {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
      };
      const rx = Math.max(box.width / 2, 1);
      const ry = Math.max(box.height / 2, 1);
      let min = Infinity;
      for (let step = 0; step < 48; step += 1) {
        const angle = (step / 48) * Math.PI * 2;
        const px = center.x + Math.cos(angle) * rx;
        const py = center.y + Math.sin(angle) * ry;
        min = Math.min(min, Math.hypot(point.x - px, point.y - py));
      }
      if (min <= threshold) return object;
    }
  }
  return null;
}

function rectIntersects(a: Bounds, b: Bounds): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/** 把任意图形拆成折线：橡皮按线段切割时需要统一的几何表示。 */
function objectPolylines(object: DrawObject): Point[][] {
  const first = object.points[0];
  const last = object.points[object.points.length - 1];
  if (!first || !last) return [];
  if (object.tool === 'pen') return [object.points];
  if (object.tool === 'line') return [[first, last]];
  if (object.tool === 'arrow') {
    return [[first, last], ...arrowHeadLines(first, last, object.width)];
  }
  if (object.tool === 'rect') {
    const box = normalizeBounds(first, last);
    return [
      [
        { x: box.x, y: box.y },
        { x: box.x + box.width, y: box.y },
        { x: box.x + box.width, y: box.y + box.height },
        { x: box.x, y: box.y + box.height },
        { x: box.x, y: box.y },
      ],
    ];
  }
  const box = normalizeBounds(first, last);
  const steps = 72;
  const points: Point[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    points.push({
      x: box.x + box.width / 2 + Math.cos(angle) * (box.width / 2),
      y: box.y + box.height / 2 + Math.sin(angle) * (box.height / 2),
    });
  }
  return [points];
}

function arrowHeadLines(from: Point, to: Point, width: number): Point[][] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const head = Math.max(10, width * 3);
  return [Math.PI / 6, -Math.PI / 6].map((offset) => [
    { x: to.x, y: to.y },
    {
      x: to.x - Math.cos(angle + offset) * head,
      y: to.y - Math.sin(angle + offset) * head,
    },
  ]);
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function samePoint(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;
}

/** 线段落在橡皮圆外的参数区间，圆内的部分会被切掉。 */
function segmentOutsideCircle(
  a: Point,
  b: Point,
  center: Point,
  radius: number,
): Array<[number, number]> {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - center.x;
  const fy = a.y - center.y;
  const lengthSq = dx * dx + dy * dy;
  const c = fx * fx + fy * fy - radius * radius;
  if (lengthSq === 0) {
    return c <= 0 ? [] : [[0, 1]];
  }
  const bCoef = 2 * (fx * dx + fy * dy);
  const disc = bCoef * bCoef - 4 * lengthSq * c;
  if (disc <= 0) return c <= 0 ? [] : [[0, 1]];
  const root = Math.sqrt(disc);
  const t1 = (-bCoef - root) / (2 * lengthSq);
  const t2 = (-bCoef + root) / (2 * lengthSq);
  const intervals: Array<[number, number]> = [];
  if (t1 > 0) intervals.push([0, Math.min(t1, 1)]);
  if (t2 < 1) intervals.push([Math.max(t2, 0), 1]);
  return intervals.filter(([start, end]) => end - start > 1e-6);
}

/** 按橡皮圆裁一条折线，返回被圆切开的若干段。 */
function clipPolyline(
  points: Point[],
  center: Point,
  radius: number,
): Point[][] {
  const runs: Point[][] = [];
  let run: Point[] | null = null;
  const finishRun = () => {
    if (run && run.length > 1) runs.push(run);
    run = null;
  };
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const intervals = segmentOutsideCircle(a, b, center, radius);
    if (intervals.length === 0) {
      finishRun();
      continue;
    }
    for (const [start, end] of intervals) {
      const from = lerpPoint(a, b, start);
      const to = lerpPoint(a, b, end);
      if (run && samePoint(run[run.length - 1]!, from)) {
        run.push(to);
      } else {
        finishRun();
        run = [from, to];
      }
    }
  }
  finishRun();
  return runs;
}

function polylineLength(points: Point[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(
      points[index]!.x - points[index - 1]!.x,
      points[index]!.y - points[index - 1]!.y,
    );
  }
  return total;
}

function polylineHitsCircle(
  points: Point[],
  center: Point,
  radius: number,
): boolean {
  for (let index = 1; index < points.length; index += 1) {
    if (distanceToSegment(center, points[index - 1]!, points[index]!) <= radius)
      return true;
  }
  return false;
}

/**
 * 橡皮擦一个对象：没碰到返回 null；碰到则返回擦剩下的笔迹。
 * 图形被擦过之后会退化成同色同粗细的笔迹段，视觉不变但可以继续局部擦除。
 */
function eraseObject(
  object: DrawObject,
  center: Point,
  radius: number,
): DrawObject[] | null {
  if (object.tool === 'text') {
    return circleHitsBounds(center, radius + 2, objectBounds(object))
      ? []
      : null;
  }
  const effective = radius + object.width / 2;
  const polylines = objectPolylines(object);
  if (!polylines.some((line) => polylineHitsCircle(line, center, effective))) {
    return null;
  }
  const pieces: DrawObject[] = [];
  for (const line of polylines) {
    for (const run of clipPolyline(line, center, effective)) {
      if (polylineLength(run) < 0.75) continue;
      pieces.push({
        id: nextId,
        tool: 'pen',
        color: object.color,
        width: object.width,
        points: run,
      });
      nextId += 1;
    }
  }
  return pieces;
}

function growTextEditor(): void {
  const el = textAreaEl.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

function openTextEditor(point: Point, existing?: DrawObject): void {
  const fontSize = existing?.fontSize ?? textFontSize(strokeWidth.value);
  const boxWidth = existing?.boxWidth ?? TEXT_BOX_WIDTH;
  const x = Math.max(0, Math.min(canvasWidth - boxWidth, point.x));
  const y = Math.max(0, Math.min(canvasHeight - fontSize * 1.5, point.y));
  textEditor.value = {
    x,
    y,
    objectId: existing?.id,
    fontSize,
    boxWidth,
    color: existing?.color ?? color.value,
  };
  textDraft.value = existing?.text ?? '';
  void nextTick(() => {
    textAreaEl.value?.focus();
    growTextEditor();
  });
}

function commitText(): void {
  const editor = textEditor.value;
  if (!editor) return;
  const text = textDraft.value.replace(/\r\n/g, '\n');
  textEditor.value = null;
  textDraft.value = '';

  if (!text.trim()) {
    if (editor.objectId) {
      snapshot();
      objects.value = objects.value.filter(
        (item) => item.id !== editor.objectId,
      );
      selectedIds.value = new Set();
      redraw();
    }
    return;
  }

  if (editor.objectId) {
    const object = objects.value.find((item) => item.id === editor.objectId);
    if (object && object.text !== text) {
      snapshot();
      object.text = text;
      measureTextObject(object);
    }
  } else {
    snapshot();
    const object: DrawObject = {
      id: nextId,
      tool: 'text',
      color: editor.color,
      width: 1,
      fontSize: editor.fontSize,
      boxWidth: editor.boxWidth,
      points: [{ x: editor.x, y: editor.y }],
      text,
    };
    nextId += 1;
    measureTextObject(object);
    objects.value = [...objects.value, object];
  }
  redraw();
}

function cancelText(): void {
  textEditor.value = null;
  textDraft.value = '';
  redraw();
}

function onDoubleClick(event: MouseEvent): void {
  if (tool.value !== 'select') return;
  const hit = hitObject(getPoint(event), 'bounds');
  if (hit?.tool === 'text') {
    openTextEditor(hit.points[0]!, hit);
  }
}

function drawHandle(ctx: CanvasRenderingContext2D, point: Point): void {
  ctx.beginPath();
  ctx.rect(point.x - 3.5, point.y - 3.5, 7, 7);
  ctx.fill();
  ctx.stroke();
}

function drawSelection(ctx: CanvasRenderingContext2D): void {
  const selected = objects.value.filter((item) =>
    selectedIds.value.has(item.id),
  );
  if (selected.length === 0) return;
  ctx.save();
  ctx.strokeStyle = '#e0a232';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.fillStyle = '#fffdf7';
  const singleText =
    selected.length === 1 && selected[0]!.tool === 'text' ? selected[0]! : null;
  if (singleText) {
    // 单个文字显示排版框和缩放手柄，拖四边改宽、拖角同时缩放字号。
    const box = textBoxRect(singleText);
    ctx.strokeRect(box.x, box.y, box.width, box.height);
    ctx.setLineDash([]);
    for (const item of textResizeHandles(singleText)) {
      drawHandle(ctx, item.point);
    }
    ctx.restore();
    return;
  }
  const bounds = unionBounds(selected);
  if (!bounds) {
    ctx.restore();
    return;
  }
  ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
  ctx.setLineDash([]);
  for (const item of scaleHandles(bounds)) {
    drawHandle(ctx, item.point);
  }
  ctx.restore();
}

function redraw(): void {
  const canvas = canvasEl.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);

  if (baseImage && baseRect) {
    ctx.drawImage(
      baseImage,
      baseRect.x,
      baseRect.y,
      baseRect.width,
      baseRect.height,
    );
  }

  for (const object of objects.value) renderObject(ctx, object);

  if (tool.value === 'select') drawSelection(ctx);

  if (marquee.value) {
    ctx.save();
    ctx.strokeStyle = '#e0a232';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(
      marquee.value.x,
      marquee.value.y,
      marquee.value.width,
      marquee.value.height,
    );
    ctx.restore();
  }

  if (tool.value === 'eraser' && hoverPoint.value) {
    ctx.save();
    ctx.strokeStyle = 'rgba(59, 58, 54, 0.55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(
      hoverPoint.value.x,
      hoverPoint.value.y,
      eraserSize.value / 2,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
    ctx.restore();
  }
}

function eraseAt(point: Point): void {
  const radius = eraserSize.value / 2;
  const remaining: DrawObject[] = [];
  let changed = false;
  for (const object of objects.value) {
    if (
      !circleHitsBounds(
        point,
        radius + object.width / 2 + 2,
        objectBounds(object),
      )
    ) {
      remaining.push(object);
      continue;
    }
    const pieces = eraseObject(object, point, radius);
    if (pieces === null) {
      remaining.push(object);
      continue;
    }
    changed = true;
    remaining.push(...pieces);
  }
  if (!changed) return;
  objects.value = remaining;
  if (selectedIds.value.size > 0) {
    const alive = new Set(remaining.map((item) => item.id));
    const kept = [...selectedIds.value].filter((id) => alive.has(id));
    if (kept.length !== selectedIds.value.size) {
      selectedIds.value = new Set(kept);
    }
  }
}

function beginMove(point: Point, list: DrawObject[]): void {
  dragMode = 'move';
  dragStart = point;
  moveOrigins = new Map(
    list.map((item) => [item.id, item.points.map((p) => ({ ...p }))]),
  );
  snapshot();
}

function beginResize(
  point: Point,
  object: DrawObject,
  handle: ResizeHandle,
): void {
  dragMode = 'resize';
  dragStart = point;
  resizeState = {
    objectId: object.id,
    handle,
    box: textBoxRect(object),
    fontSize: object.fontSize ?? 20,
    boxWidth: object.boxWidth ?? TEXT_BOX_WIDTH,
  };
  snapshot();
}

/** 左右边只改排版宽度让文字重排；四角按宽度比例同时缩放字号。 */
function applyResize(object: DrawObject, point: Point): void {
  const state = resizeState;
  const origin = object.points[0];
  if (!state || !origin) return;
  const left = state.handle.includes('w');
  const top = state.handle.includes('n');
  const corner = state.handle.length === 2;
  const anchorX = left ? state.box.x + state.box.width : state.box.x;
  const rawWidth = left ? anchorX - point.x : point.x - anchorX;
  const width = Math.max(MIN_TEXT_BOX, Math.min(canvasWidth - 8, rawWidth));
  object.boxWidth = width;
  object.fontSize = corner
    ? Math.max(8, Math.min(160, state.fontSize * (width / state.boxWidth)))
    : state.fontSize;
  measureTextObject(object);
  const height = object.textHeight ?? state.box.height;
  origin.x = left ? anchorX - width : anchorX;
  origin.y = top ? state.box.y + state.box.height - height : state.box.y;
  origin.x = Math.max(0, Math.min(canvasWidth - width, origin.x));
  origin.y = Math.max(0, Math.min(canvasHeight - height, origin.y));
}

function beginScale(
  point: Point,
  list: DrawObject[],
  box: Bounds,
  handle: ResizeHandle,
): void {
  dragMode = 'scale';
  dragStart = point;
  scaleState = {
    handle,
    box: { ...box },
    entries: list.map((item) => ({
      id: item.id,
      points: item.points.map((itemPoint) => ({ ...itemPoint })),
      width: item.width,
      fontSize: item.fontSize,
      boxWidth: item.boxWidth,
    })),
  };
  snapshot();
}

function clampScale(value: number): number {
  return Math.max(0.05, Math.min(20, value));
}

/** 圈选缩放：按外接框的比例变换所有点，文字跟着缩放字号并重排。 */
function applyScale(point: Point): void {
  const state = scaleState;
  if (!state) return;
  const box = state.box;
  const handle = state.handle;
  const left = handle.includes('w');
  const top = handle.includes('n');
  const anchorX = left ? box.x + box.width : box.x;
  const anchorY = top ? box.y + box.height : box.y;
  const scaleX =
    box.width >= 8 && (left || handle.includes('e'))
      ? clampScale(
          Math.abs(
            (left ? box.x + box.width - point.x : point.x - box.x) / box.width,
          ),
        )
      : 1;
  const scaleY =
    box.height >= 8 && (top || handle.includes('s'))
      ? clampScale(
          Math.abs(
            (top ? box.y + box.height - point.y : point.y - box.y) / box.height,
          ),
        )
      : 1;
  const widthScale = Math.max(0.25, Math.min(8, Math.sqrt(scaleX * scaleY)));
  for (const entry of state.entries) {
    const object = objects.value.find((item) => item.id === entry.id);
    if (!object) continue;
    object.points = entry.points.map((itemPoint) => ({
      x: anchorX + (itemPoint.x - anchorX) * scaleX,
      y: anchorY + (itemPoint.y - anchorY) * scaleY,
    }));
    object.width = Math.max(0.5, entry.width * widthScale);
    if (object.tool === 'text') {
      object.fontSize = Math.max(
        8,
        Math.min(160, (entry.fontSize ?? 20) * Math.min(scaleX, scaleY)),
      );
      object.boxWidth = Math.max(
        8,
        (entry.boxWidth ?? TEXT_BOX_WIDTH) * scaleX,
      );
      measureTextObject(object);
    }
  }
}

function onPointerDown(event: PointerEvent): void {
  const canvas = canvasEl.value;
  if (!canvas || event.button !== 0) return;
  if (textEditor.value) return;
  event.preventDefault();
  const point = getPoint(event);

  if (tool.value === 'text') {
    const hit = hitObject(point, 'bounds');
    if (hit?.tool === 'text') {
      openTextEditor(hit.points[0]!, hit);
    } else {
      openTextEditor(point);
    }
    return;
  }

  activePointer = event.pointerId;
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // 某些合成事件/旧 WebView 不支持指针捕获，不影响绘制
  }

  if (tool.value === 'select') {
    const selected = objects.value.filter((item) =>
      selectedIds.value.has(item.id),
    );
    const singleText =
      selected.length === 1 && selected[0]!.tool === 'text'
        ? selected[0]!
        : null;
    if (singleText) {
      const handle =
        hitResizeHandle(point, singleText) ?? hitBoxBorder(point, singleText);
      if (handle) {
        beginResize(point, singleText, handle);
        redraw();
        return;
      }
    } else if (selected.length > 0) {
      const bounds = unionBounds(selected);
      const handle = bounds ? hitHandleAt(point, scaleHandles(bounds)) : null;
      if (handle && bounds) {
        beginScale(point, selected, bounds, handle);
        redraw();
        return;
      }
    }
    const hit = hitObject(point, 'bounds');
    if (hit) {
      if (!selectedIds.value.has(hit.id)) {
        selectedIds.value = new Set([hit.id]);
      }
      beginMove(
        point,
        objects.value.filter((item) => selectedIds.value.has(item.id)),
      );
    } else {
      const selected = objects.value.filter((item) =>
        selectedIds.value.has(item.id),
      );
      const selectionBounds = unionBounds(selected);
      // 点在选区内部的空白处也拖动整组，而不是重新框选
      if (selectionBounds && pointInBounds(point, selectionBounds)) {
        beginMove(point, selected);
      } else {
        dragMode = 'marquee';
        marqueeStart = point;
        marquee.value = { x: point.x, y: point.y, width: 0, height: 0 };
        selectedIds.value = new Set();
      }
    }
    redraw();
    return;
  }

  if (tool.value === 'eraser') {
    dragMode = 'erase';
    snapshot();
    eraseAt(point);
    redraw();
    return;
  }

  const activeTool = tool.value as DrawTool;
  snapshot();
  const object: DrawObject = {
    id: nextId,
    tool: activeTool,
    color: color.value,
    width: strokeWidth.value,
    points: activeTool === 'pen' ? [point] : [point, point],
  };
  nextId += 1;
  objects.value = [...objects.value, object];
  liveObject = object;
  dragMode = 'draw';
  redraw();
}

function onPointerMove(event: PointerEvent): void {
  const point = getPoint(event);
  if (tool.value === 'eraser') {
    hoverPoint.value = point;
    if (activePointer !== event.pointerId) {
      redraw();
      return;
    }
  }

  if (activePointer !== event.pointerId) {
    if (tool.value === 'select') updateHoverCursor(point);
    return;
  }

  if (dragMode === 'draw' && liveObject) {
    if (liveObject.tool === 'pen') {
      liveObject.points.push(point);
    } else {
      liveObject.points[1] = point;
    }
    redraw();
    return;
  }

  if (dragMode === 'erase') {
    eraseAt(point);
    redraw();
    return;
  }

  if (dragMode === 'marquee' && marqueeStart) {
    marquee.value = normalizeBounds(marqueeStart, point);
    redraw();
    return;
  }

  if (dragMode === 'move' && dragStart) {
    const dx = point.x - dragStart.x;
    const dy = point.y - dragStart.y;
    for (const object of objects.value) {
      const origin = moveOrigins.get(object.id);
      if (!origin) continue;
      object.points = origin.map((p) => ({
        x: Math.max(0, Math.min(canvasWidth, p.x + dx)),
        y: Math.max(0, Math.min(canvasHeight, p.y + dy)),
      }));
    }
    redraw();
    return;
  }

  if (dragMode === 'resize' && resizeState) {
    const object = objects.value.find(
      (item) => item.id === resizeState?.objectId,
    );
    if (object) applyResize(object, point);
    redraw();
    return;
  }

  if (dragMode === 'scale') {
    applyScale(point);
    redraw();
  }
}

function resizeCursor(handle: ResizeHandle): string {
  if (handle === 'n' || handle === 's') return 'ns-resize';
  if (handle === 'w' || handle === 'e') return 'ew-resize';
  if (handle === 'ne' || handle === 'sw') return 'nesw-resize';
  return 'nwse-resize';
}

/** 圈选模式下给手柄和对象换鼠标指针，提示这里可以缩放或拖动。 */
function updateHoverCursor(point: Point): void {
  const canvas = canvasEl.value;
  if (!canvas) return;
  const selected = objects.value.filter((item) =>
    selectedIds.value.has(item.id),
  );
  const singleText =
    selected.length === 1 && selected[0]!.tool === 'text' ? selected[0]! : null;
  let handle: ResizeHandle | null = null;
  if (singleText) {
    handle =
      hitResizeHandle(point, singleText) ?? hitBoxBorder(point, singleText);
  } else if (selected.length > 0) {
    const bounds = unionBounds(selected);
    if (bounds) handle = hitHandleAt(point, scaleHandles(bounds));
  }
  canvas.style.cursor = handle
    ? resizeCursor(handle)
    : hitObject(point, 'bounds')
      ? 'move'
      : 'crosshair';
}

function endPointer(event: PointerEvent): void {
  if (activePointer !== event.pointerId) return;
  const canvas = canvasEl.value;

  if (dragMode === 'marquee' && marquee.value) {
    const area = marquee.value;
    selectedIds.value = new Set(
      objects.value
        .filter((item) => rectIntersects(objectBounds(item), area))
        .map((item) => item.id),
    );
  }

  if (canvas && canvas.hasPointerCapture(event.pointerId)) {
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略
    }
  }
  activePointer = null;
  dragMode = null;
  liveObject = null;
  dragStart = null;
  marqueeStart = null;
  marquee.value = null;
  moveOrigins = new Map();
  resizeState = null;
  scaleState = null;
  redraw();
}

function onPointerLeave(): void {
  hoverPoint.value = null;
  if (canvasEl.value) canvasEl.value.style.cursor = '';
  redraw();
}

function selectTool(next: Tool): void {
  tool.value = next;
  if (next !== 'select') selectedIds.value = new Set();
  if (canvasEl.value) canvasEl.value.style.cursor = '';
  redraw();
}

function deleteSelected(): void {
  if (!hasSelection.value) return;
  snapshot();
  objects.value = objects.value.filter(
    (item) => !selectedIds.value.has(item.id),
  );
  selectedIds.value = new Set();
  redraw();
}

function clearCanvas(): void {
  if (isEmpty.value) return;
  snapshot();
  objects.value = [];
  selectedIds.value = new Set();
  redraw();
}

function exportDrawing(): void {
  if (textEditor.value) {
    commitText();
  }
  // 只是打开看了一眼、没有添加任何笔画：原样返回，避免无意义的重新编码。
  if (props.background && objects.value.length === 0) {
    emit('insert', props.background);
    return;
  }
  const objectBounds = unionBounds(objects.value);
  const bounds = mergeBounds(baseRect, objectBounds);
  if (!bounds) return;
  const pad = baseRect ? 0 : CROP_PADDING;
  const cropX = Math.max(0, Math.floor(bounds.x - pad));
  const cropY = Math.max(0, Math.floor(bounds.y - pad));
  const cropRight = Math.min(
    canvasWidth,
    Math.ceil(bounds.x + bounds.width + pad),
  );
  const cropBottom = Math.min(
    canvasHeight,
    Math.ceil(bounds.y + bounds.height + pad),
  );
  const width = Math.max(1, cropRight - cropX);
  const height = Math.max(1, cropBottom - cropY);
  // 编辑已有图片时，输出分辨率跟随原图，避免把低分辨率图放大成体积很大的假高清。
  const outputScale = baseRect
    ? Math.min(
        3,
        Math.max(0.5, (baseImage?.naturalWidth ?? 1) / baseRect.width),
      )
    : dpr;

  const output = document.createElement('canvas');
  output.width = Math.round(width * outputScale);
  output.height = Math.round(height * outputScale);
  const ctx = output.getContext('2d');
  if (!ctx) return;
  // JPEG 原图继续用 JPEG，避免照片重新编辑后因 PNG 编码体积暴涨。
  const sourceMime = /^data:image\/(jpe?g|png|webp|gif);/i.exec(
    baseImage?.src ?? '',
  )?.[1];
  const encodeJpeg = sourceMime === 'jpeg' || sourceMime === 'jpg';
  if (encodeJpeg) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, output.width, output.height);
  }
  ctx.setTransform(outputScale, 0, 0, outputScale, 0, 0);
  ctx.translate(-cropX, -cropY);
  if (baseImage && baseRect) {
    ctx.drawImage(
      baseImage,
      baseRect.x,
      baseRect.y,
      baseRect.width,
      baseRect.height,
    );
  }
  for (const object of objects.value) renderObject(ctx, object);
  emit(
    'insert',
    encodeJpeg
      ? output.toDataURL('image/jpeg', 0.9)
      : output.toDataURL('image/png'),
  );
}

function reset(): void {
  clearBackground();
  if (canvasEl.value) canvasEl.value.style.cursor = '';
  objects.value = [];
  selectedIds.value = new Set();
  undoStack.value = [];
  redoStack.value = [];
  tool.value = 'pen';
  color.value = COLORS[0] as string;
  strokeWidth.value = 3;
  marquee.value = null;
  nextId = 1;
  activePointer = null;
  dragMode = null;
  liveObject = null;
  dragStart = null;
  marqueeStart = null;
  moveOrigins = new Map();
  resizeState = null;
  scaleState = null;
  hoverPoint.value = null;
  textEditor.value = null;
  textDraft.value = '';
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.visible) return;
  if (textEditor.value) return;
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (modifier && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    redo();
    return;
  }
  if (
    (event.key === 'Delete' || event.key === 'Backspace') &&
    hasSelection.value
  ) {
    event.preventDefault();
    deleteSelected();
  }
}

let resizeObserver: ResizeObserver | null = null;

watch(canvasEl, (canvas) => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (!canvas) return;
  setupCanvas();
  const wrap = canvas.parentElement;
  if (wrap && typeof ResizeObserver !== 'undefined') {
    // 窗口尺寸变化时同步画布分辨率，避免位图被拉伸变糊
    resizeObserver = new ResizeObserver(() => setupCanvas());
    resizeObserver.observe(wrap);
  }
});

watch(
  () => props.visible,
  async (visible) => {
    if (!visible) {
      clearBackground();
      return;
    }
    reset();
    await nextTick();
    setupCanvas();
    if (props.background) loadBackground(props.background);
  },
);

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  if (props.visible) {
    await nextTick();
    setupCanvas();
    if (props.background) loadBackground(props.background);
  }
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <PixelModal
    :visible="visible"
    :title="background ? t('note.editImage') : t('note.drawTitle')"
    size="xl"
    :z-index="400"
    @close="emit('close')"
  >
    <div class="draw-dialog">
      <div class="draw-canvas-wrap">
        <canvas
          ref="canvasEl"
          class="draw-canvas"
          tabindex="0"
          :aria-label="t('note.drawTitle')"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="endPointer"
          @pointercancel="endPointer"
          @pointerleave="onPointerLeave"
          @dblclick="onDoubleClick"
        />
        <textarea
          v-if="textEditor"
          ref="textAreaEl"
          v-model="textDraft"
          class="draw-text-input"
          :style="textEditorStyle"
          :aria-label="t('note.toolText')"
          rows="1"
          spellcheck="false"
          @input="growTextEditor"
          @blur="commitText"
          @pointerdown.stop
          @keydown.ctrl.enter.prevent.stop="commitText"
          @keydown.meta.enter.prevent.stop="commitText"
          @keydown.esc.stop.prevent="cancelText"
        />
        <div v-if="isEmpty && !textEditor && !hasBackground" class="draw-empty">
          {{ t('note.drawHint') }}
        </div>
      </div>

      <div class="draw-toolbar">
        <div class="draw-group">
          <button
            v-for="item in tools"
            :key="item.id"
            type="button"
            class="draw-tool"
            :class="{ 'is-active': tool === item.id }"
            :aria-label="t(item.labelKey)"
            :aria-pressed="tool === item.id"
            :title="t(item.labelKey)"
            @click="selectTool(item.id)"
          >
            <PixelIcon :name="item.icon" :size="18" aria-hidden="true" />
          </button>
        </div>

        <div class="draw-group">
          <button
            v-for="swatch in COLORS"
            :key="swatch"
            type="button"
            class="draw-color"
            :class="{ 'is-active': color === swatch }"
            :style="{ backgroundColor: swatch }"
            :aria-label="`${t('note.drawColor')} ${swatch}`"
            :title="`${t('note.drawColor')} ${swatch}`"
            @click="color = swatch"
          />
        </div>

        <div v-if="tool === 'eraser'" class="draw-group">
          <button
            v-for="item in ERASER_SIZES"
            :key="item.size"
            type="button"
            class="draw-width draw-eraser"
            :class="{ 'is-active': eraserSize === item.size }"
            :aria-label="`${t('note.eraserSize')} ${item.size}px`"
            :title="`${t('note.eraserSize')} ${item.size}px`"
            @click="eraserSize = item.size"
          >
            <span
              :style="{ width: `${item.dot}px`, height: `${item.dot}px` }"
            />
          </button>
        </div>

        <div v-else class="draw-group">
          <button
            v-for="size in WIDTHS"
            :key="size"
            type="button"
            class="draw-width"
            :class="{ 'is-active': strokeWidth === size }"
            :aria-label="`${t('note.drawWidth')} ${size}px`"
            :title="`${t('note.drawWidth')} ${size}px`"
            @click="strokeWidth = size"
          >
            <span :style="{ width: `${size * 3 + 4}px` }" />
          </button>
        </div>

        <div class="draw-group draw-history">
          <button
            type="button"
            class="draw-action"
            :aria-label="t('note.undo')"
            :title="t('note.undo')"
            :disabled="!canUndo"
            @click="undo"
          >
            <PixelIcon name="arrow-left" :size="16" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="draw-action"
            :aria-label="t('note.redo')"
            :title="t('note.redo')"
            :disabled="!canRedo"
            @click="redo"
          >
            <PixelIcon name="arrow-right" :size="16" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="draw-action"
            :aria-label="t('note.deleteSelected')"
            :title="t('note.deleteSelected')"
            :disabled="!hasSelection"
            @click="deleteSelected"
          >
            <PixelIcon name="trash" :size="16" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="draw-action"
            :aria-label="t('note.clear')"
            :title="t('note.clear')"
            :disabled="isEmpty"
            @click="clearCanvas"
          >
            <PixelIcon name="close" :size="16" aria-hidden="true" />
          </button>
        </div>

        <div class="draw-actions">
          <PixelButton size="sm" variant="ghost" @click="emit('close')">
            {{ t('common.cancel') }}
          </PixelButton>
          <PixelButton size="sm" :disabled="!canInsert" @click="exportDrawing">
            {{ t('note.drawInsert') }}
          </PixelButton>
        </div>
      </div>
    </div>
  </PixelModal>
</template>

<style scoped>
.draw-dialog {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--ld-space-10);
  min-height: 0;
}

.draw-canvas-wrap {
  position: relative;
  flex: 1;
  width: 100%;
  min-height: 0;
  margin: 0 auto;
  overflow: hidden;
  background-color: #fffdf7;
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
}

.draw-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: crosshair;
  touch-action: none;
}

.draw-text-input {
  position: absolute;
  z-index: 3;
  box-sizing: border-box;
  padding: 0;
  margin: 0;
  overflow: hidden;
  background-color: rgba(255, 253, 247, 0.94);
  border: 1px dashed var(--ld-accent);
  border-radius: 2px;
  font-family: 'Noto Sans SC', 'Microsoft YaHei', sans-serif;
  resize: none;
  outline: none;
  white-space: pre-wrap;
}

.draw-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ld-faint);
  font-size: var(--ld-fs-caption);
  pointer-events: none;
  user-select: none;
}

.draw-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ld-space-8);
}

.draw-group {
  display: flex;
  align-items: center;
  gap: 3px;
  padding-right: var(--ld-space-8);
  border-right: 1px solid var(--ld-line);
}

.draw-tool,
.draw-action,
.draw-width {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.draw-tool :deep(.pxi),
.draw-action :deep(.pxi) {
  background-color: currentColor;
}

.draw-tool:hover,
.draw-action:not(:disabled):hover,
.draw-width:hover {
  background-color: var(--ld-hover);
  color: var(--ld-ink);
}

.draw-tool.is-active,
.draw-width.is-active {
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
  color: var(--ld-ink);
}

.draw-action:disabled {
  opacity: 0.35;
  cursor: default;
}

.draw-color {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.16);
  border-radius: 50%;
  cursor: pointer;
}

.draw-color.is-active {
  box-shadow:
    0 0 0 2px var(--ld-panel),
    0 0 0 4px var(--ld-ink);
}

.draw-width span {
  display: block;
  height: 3px;
  background-color: currentColor;
  border-radius: 2px;
}

/* 橡皮用空心圆点表示直径，和画笔的实心横条区分开。 */
.draw-eraser span {
  height: auto;
  background-color: transparent;
  border: 1.5px solid currentColor;
  border-radius: 50%;
}

.draw-history {
  margin-left: auto;
  border-right: 0;
}

.draw-actions {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
}
</style>
