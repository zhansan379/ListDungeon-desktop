/**
 * 城镇地图：把技能系映射成一张地图上的一块地。
 *
 * 只做纯计算（尺寸、布局、等级映射、点亮格数），不依赖平台与界面，
 * 桌面端与移动端可共用。渲染层拿 TownRegion 自行决定怎么画。
 *
 * 三个信号分开表达，都是「学过多少 / 现在记住多少」的直读，不掺技能系等级：
 * - 卡片数量 → 地块多大（内容有多少）
 * - 已学（只增不减）→ 点亮多少格（走过的地方）
 * - 掌握（可涨可跌，按间隔 / 30 天连续计分）→ 每栋楼多高、草地多饱和
 */

/** 内容块大小：没有章节的卡片每 12 张切一块，一块对应一栋楼。 */
export const TOWN_BLOCK_SIZE = 12;

/** 把间隔天数折算成 0..1 的掌握分：30 天算「记牢」。 */
export const TOWN_MASTERY_DAYS = 30;

/** 单张卡片的状态，由数据层投影成这个形状再切块。 */
export interface TownCardState {
  /** 复习过至少一次。 */
  learned: boolean;
  /** 掌握分 0..1，来自上次排程的间隔天数。 */
  score: number;
  /** 所属章节；null 表示未分章节。 */
  chapterId: string | null;
  /** 章节名，用来给副楼/详情面板起名。 */
  chapterName: string | null;
}

/** 一个内容块的聚合结果（切块函数的产物）。 */
export interface TownBlockInput {
  cardCount: number;
  learnedCount: number;
  /** 块内平均掌握分 0..1。 */
  score: number;
  /** 章节名；未分章节的块为 null。 */
  label: string | null;
}

/** 渲染用的内容块：带比例和楼高等级。 */
export interface TownBlock {
  cardCount: number;
  learnedCount: number;
  /** 块内已学比例。 */
  learned: number;
  /** 块内平均掌握分 0..1。 */
  score: number;
  /** 楼高等级 1..3，只看这一块自己的掌握分。 */
  level: 1 | 2 | 3;
  /** 一块都没学过就不盖楼。 */
  visible: boolean;
  /** 章节名；未分章节为 null。 */
  label: string | null;
}

/** 一个技能系的原始进度，由数据层聚合得到。 */
export interface TownDeckInput {
  id: string;
  name: string;
  groupName: string | null;
  cardCount: number;
  /** 复习过至少一次的卡片数，决定区域点亮多少格。 */
  learnedCount: number;
  dueCount: number;
  newCount: number;
  /** 按章节或固定大小切好的内容块，一块对应一栋楼。 */
  blocks: TownBlockInput[];
}

export interface TownFootprint {
  /** 横向格数。 */
  width: number;
  /** 进深格数。 */
  depth: number;
}

export interface TownTile {
  x: number;
  z: number;
  /** 到地块中心的平方距离，用于从中心向外点亮。 */
  distance: number;
}

export interface TownRegion extends Omit<TownDeckInput, 'blocks'> {
  /** 地块中心，单位是一格（渲染层再乘世界尺寸）。 */
  centerX: number;
  centerZ: number;
  plotWidth: number;
  plotDepth: number;
  /** 地块总格数。 */
  tileCount: number;
  /** 整块地的平均掌握分 0..1，决定草地饱和度。 */
  mastery: number;
  /** learnedCount / cardCount。 */
  learned: number;
  /** 区域内点亮的格子数。 */
  litTiles: number;
  /** 建筑外观编号 0..3，由 id 稳定派生。 */
  variant: number;
  /** 内容块：一块一栋楼，楼高看这一块自己的掌握分。 */
  blocks: TownBlock[];
}

export interface TownLayout {
  regions: TownRegion[];
  /** 整张地图的包围盒，单位是一格。 */
  width: number;
  depth: number;
}

/** 地块之间的间隔（一格 = 1）。 */
export const TOWN_PLOT_GAP = 1;
export const TOWN_ROW_GAP = 1;

/**
 * 卡片数量 → 地块尺寸，不设上限。
 * 面积按卡数的 0.7 次方增长：比线性温和，但卡片翻倍地块仍然继续变大，
 * 不会像线性那样让 1000 张的课占满整屏。
 */
export function townFootprint(cardCount: number): TownFootprint {
  if (cardCount <= 9) return { width: 3, depth: 3 };
  const area = Math.round(9 * (cardCount / 9) ** 0.7);
  const width = Math.max(3, Math.ceil(Math.sqrt(area * 1.2)));
  const depth = Math.max(3, Math.ceil(area / width));
  return { width, depth };
}

/** 间隔天数 → 掌握分；没学过直接 0。 */
export function townCardScore(intervalDays: number, learned: boolean): number {
  if (!learned) return 0;
  const days = Number.isFinite(intervalDays) ? Math.max(0, intervalDays) : 0;
  return Math.min(1, days / TOWN_MASTERY_DAYS);
}

/**
 * 切内容块：优先按章节（card.chapter_id），同一章节连续出现算一块；
 * 没有章节的卡片按固定张数切。顺序沿用卡片的 sort_order。
 */
export function chunkTownBlocks(
  cards: TownCardState[],
  size = TOWN_BLOCK_SIZE,
): TownBlockInput[] {
  const step = Math.max(1, Math.floor(size));
  const groups: Array<{ cards: TownCardState[]; label: string | null }> = [];
  let chapter: TownCardState[] = [];
  let chapterLabel: string | null = null;
  let chapterId: string | null = null;
  let loose: TownCardState[] = [];

  const flushChapter = (): void => {
    if (chapter.length > 0)
      groups.push({ cards: chapter, label: chapterLabel });
    chapter = [];
    chapterLabel = null;
  };

  for (const card of cards) {
    const id = card.chapterId || null;
    if (id) {
      if (loose.length > 0) {
        groups.push({ cards: loose, label: null });
        loose = [];
      }
      if (chapterId === id) {
        chapter.push(card);
      } else {
        flushChapter();
        chapterId = id;
        chapterLabel = card.chapterName || null;
        chapter = [card];
      }
    } else {
      flushChapter();
      chapterId = null;
      loose.push(card);
      if (loose.length >= step) {
        groups.push({ cards: loose, label: null });
        loose = [];
      }
    }
  }
  flushChapter();
  if (loose.length > 0) groups.push({ cards: loose, label: null });

  return groups.map(({ cards: group, label }) => {
    const learnedCount = group.filter((card) => card.learned).length;
    const total = group.reduce((sum, card) => sum + card.score, 0);
    return {
      cardCount: group.length,
      learnedCount,
      score: group.length > 0 ? total / group.length : 0,
      label,
    };
  });
}

/** 雕像角色；素材不在仓库里时渲染层自动跳过，不影响布局。 */
export const TOWN_STATUE_MODELS = [
  'frog',
  'cat',
  'rabbit',
  'bear',
  'dragon',
  'mouse',
] as const;

export type TownStatueName = (typeof TOWN_STATUE_MODELS)[number];

/** 整座城镇最多立 3 座雕像，所有技能系加起来也不超过。 */
export const TOWN_STATUE_LIMIT = 3;

/**
 * 掌握分 → 想立的雕像数：掌握越好想立得越多，单块最多 3 个。
 * 门槛刻意比楼高（0.34 / 0.67）低一点，雕像先出现，楼再长高。
 */
export function townStatueCount(mastery: number): number {
  if (mastery >= 0.66) return 3;
  if (mastery >= 0.4) return 2;
  if (mastery >= 0.16) return 1;
  return 0;
}

/**
 * 给整座城镇分雕像：掌握从高到低依次发放，每个角色只出现一次，
 * 且全图合计最多 TOWN_STATUE_LIMIT 座。
 * 同一份进度每次打开分配结果相同。
 */
export function planTownStatues(
  regions: Array<{ id: string; mastery: number }>,
): Map<string, TownStatueName[]> {
  let seed = 7;
  for (const region of regions) {
    for (let index = 0; index < region.id.length; index += 1) {
      seed = (seed * 31 + region.id.charCodeAt(index)) >>> 0;
    }
  }

  // 先按同一颗种子洗牌，再按掌握顺序发放，角色分布看起来是随机的。
  const pool = [...TOWN_STATUE_MODELS];
  for (let index = pool.length - 1; index > 0; index -= 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const swap = seed % (index + 1);
    [pool[index], pool[swap]] = [pool[swap]!, pool[index]!];
  }

  const plan = new Map<string, TownStatueName[]>();
  const ordered = [...regions].sort(
    (a, b) => b.mastery - a.mastery || (a.id < b.id ? -1 : 1),
  );
  let remaining = TOWN_STATUE_LIMIT;
  for (const region of ordered) {
    const count = Math.min(townStatueCount(region.mastery), remaining);
    const picked = pool.splice(0, count);
    plan.set(region.id, picked);
    remaining -= picked.length;
  }
  return plan;
}

/** 楼高：只看这一块自己的掌握分，0.34 / 0.67 两档。 */
export function townBlockLevel(score: number): 1 | 2 | 3 {
  if (score >= 0.67) return 3;
  if (score >= 0.34) return 2;
  return 1;
}

/** 稳定的小整数哈希：同一技能系每次打开都是同一种建筑外观。 */
export function townVariant(id: string, variants = 4): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return hash % variants;
}

/**
 * 地块内每一格的坐标，按离中心由近到远排序。
 * 点亮时从中心往外长，地块一大也还是「中间先亮」。
 */
export function townTileOffsets(width: number, depth: number): TownTile[] {
  const tiles: TownTile[] = [];
  for (let ix = 0; ix < width; ix += 1) {
    for (let iz = 0; iz < depth; iz += 1) {
      const x = ix - (width - 1) / 2;
      const z = iz - (depth - 1) / 2;
      tiles.push({ x, z, distance: x * x + z * z });
    }
  }
  tiles.sort(
    (a, b) =>
      a.distance - b.distance ||
      Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x) ||
      a.z - b.z ||
      a.x - b.x,
  );
  return tiles;
}

/** 把聚合后的内容块换算成渲染用的比例与等级。 */
export function toTownBlock(block: TownBlockInput): TownBlock {
  const learned =
    block.cardCount > 0 ? block.learnedCount / block.cardCount : 0;
  return {
    cardCount: block.cardCount,
    learnedCount: block.learnedCount,
    learned,
    score: block.score,
    level: townBlockLevel(block.score),
    visible: block.learnedCount > 0,
    label: block.label,
  };
}

export function townLitTiles(
  learnedCount: number,
  cardCount: number,
  tileCount: number,
): number {
  if (cardCount <= 0 || tileCount <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, learnedCount / cardCount));
  return Math.min(tileCount, Math.round(ratio * tileCount));
}

/**
 * 按输入顺序逐行铺开，行内放不下就换行；奇数行反向，形成蛇形。
 * 每行独立居中，所以宽度不一时边缘是参差的，比强制对齐更像村镇。
 * 没有卡片的技能系不上图，避免地图被空地块占满。
 */
export function layoutTown(decks: TownDeckInput[]): TownLayout {
  const visible = decks.filter((deck) => deck.cardCount > 0);
  if (visible.length === 0) return { regions: [], width: 0, depth: 0 };

  const items = visible.map((deck, index) => ({
    deck,
    index,
    footprint: townFootprint(deck.cardCount),
  }));

  const totalArea = items.reduce(
    (sum, item) => sum + item.footprint.width * item.footprint.depth,
    0,
  );
  const targetWidth = Math.ceil(Math.sqrt(totalArea) * 1.45 + 2);

  const rows: Array<{ items: typeof items; width: number }> = [];
  let row: { items: typeof items; width: number } = { items: [], width: 0 };
  for (const item of items) {
    const extra =
      row.items.length === 0
        ? item.footprint.width
        : TOWN_PLOT_GAP + item.footprint.width;
    if (row.items.length > 0 && row.width + extra > targetWidth) {
      rows.push(row);
      row = { items: [], width: 0 };
    }
    row.width +=
      row.items.length === 0
        ? item.footprint.width
        : TOWN_PLOT_GAP + item.footprint.width;
    row.items.push(item);
  }
  if (row.items.length > 0) rows.push(row);

  const rowDepths = rows.map((entry) =>
    Math.max(...entry.items.map((item) => item.footprint.depth)),
  );
  const totalDepth =
    rowDepths.reduce((sum, depth) => sum + depth, 0) +
    TOWN_ROW_GAP * (rows.length - 1);
  const maxWidth = Math.max(...rows.map((entry) => entry.width));

  const regions: Array<TownRegion | undefined> = new Array(visible.length);
  let zTop = -totalDepth / 2;

  rows.forEach((entry, rowIndex) => {
    const depth = rowDepths[rowIndex];
    const centerZ = zTop + depth / 2;
    const ordered =
      rowIndex % 2 === 0 ? entry.items : [...entry.items].reverse();
    let left = -entry.width / 2;

    for (const item of ordered) {
      const { footprint, deck } = item;
      const centerX = left + footprint.width / 2;
      left += footprint.width + TOWN_PLOT_GAP;

      const tileCount = footprint.width * footprint.depth;
      const learned =
        deck.cardCount > 0 ? deck.learnedCount / deck.cardCount : 0;
      const mastery =
        deck.cardCount > 0
          ? deck.blocks.reduce(
              (sum, block) => sum + block.score * block.cardCount,
              0,
            ) / deck.cardCount
          : 0;

      // 按原始顺序回填，蛇形只影响坐标，不影响返回数组的次序。
      regions[item.index] = {
        ...deck,
        centerX,
        centerZ,
        plotWidth: footprint.width,
        plotDepth: footprint.depth,
        tileCount,
        mastery: Math.min(1, Math.max(0, mastery)),
        learned: Math.min(1, Math.max(0, learned)),
        litTiles: townLitTiles(deck.learnedCount, deck.cardCount, tileCount),
        variant: townVariant(deck.id),
        blocks: deck.blocks.map(toTownBlock),
      };
    }

    zTop += depth + TOWN_ROW_GAP;
  });

  return {
    regions: regions.filter((region): region is TownRegion => Boolean(region)),
    width: maxWidth,
    depth: totalDepth,
  };
}

/** 掌握最好的技能系获得广场地标；卡片太少的不参与，避免 3 张卡 100% 抢走地标。 */
export function pickLandmark(regions: TownRegion[]): string | null {
  const eligible = regions.filter(
    (region) => region.cardCount >= 12 && region.mastery > 0,
  );
  if (eligible.length === 0) return null;
  return eligible.reduce((best, region) => {
    if (region.mastery > best.mastery) return region;
    if (region.mastery === best.mastery && region.cardCount > best.cardCount)
      return region;
    return best;
  }).id;
}

export interface TownRoadBand {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  orientation: 'horizontal' | 'vertical';
}

/**
 * 街道：按布局推导成一条条**矩形带**，直接画进地基贴图。
 * - 相邻两行之间一条横街；
 * - 同一行相邻地块之间一条纵街，上下接到横街。
 * 不再吸附到整数格，也不会被地块裁断，所以不会出现断头或错位。
 */
export function buildTownRoadBands(layout: TownLayout): TownRoadBand[] {
  const { regions } = layout;
  if (regions.length < 2) return [];

  const rowMap = new Map<number, TownRegion[]>();
  for (const region of regions) {
    const key = Math.round(region.centerZ * 100) / 100;
    const bucket = rowMap.get(key);
    if (bucket) bucket.push(region);
    else rowMap.set(key, [region]);
  }

  const rows = [...rowMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, items]) => ({
      items: [...items].sort((a, b) => a.centerX - b.centerX),
      top: Math.min(...items.map((r) => r.centerZ - r.plotDepth / 2)),
      bottom: Math.max(...items.map((r) => r.centerZ + r.plotDepth / 2)),
      left: Math.min(...items.map((r) => r.centerX - r.plotWidth / 2)),
      right: Math.max(...items.map((r) => r.centerX + r.plotWidth / 2)),
    }));

  const bands: TownRoadBand[] = [];
  const half = 0.5;

  // 行间横街：铺满两侧地块的外沿，向左右各伸半格。
  const streetZ: number[] = [];
  for (let index = 0; index < rows.length - 1; index += 1) {
    const upper = rows[index];
    const lower = rows[index + 1];
    const center = (upper.bottom + lower.top) / 2;
    streetZ.push(center);
    bands.push({
      x1: Math.min(upper.left, lower.left) - half,
      x2: Math.max(upper.right, lower.right) + half,
      z1: center - half,
      z2: center + half,
      orientation: 'horizontal',
    });
  }

  // 行内纵街：从上一行横街（或本行上沿）连到下一行横街（或本行下沿）。
  rows.forEach((row, rowIndex) => {
    const startZ = rowIndex > 0 ? streetZ[rowIndex - 1] : row.top - half;
    const endZ =
      rowIndex < streetZ.length ? streetZ[rowIndex] : row.bottom + half;

    for (let index = 0; index < row.items.length - 1; index += 1) {
      const left = row.items[index];
      const right = row.items[index + 1];
      const center =
        (left.centerX +
          left.plotWidth / 2 +
          right.centerX -
          right.plotWidth / 2) /
        2;
      bands.push({
        x1: center - half,
        x2: center + half,
        z1: Math.min(startZ, endZ) - half,
        z2: Math.max(startZ, endZ) + half,
        orientation: 'vertical',
      });
    }
  });

  return bands;
}
