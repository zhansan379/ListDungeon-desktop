import { describe, expect, it } from 'vitest';
import {
  buildTownRoadBands,
  chunkTownBlocks,
  layoutTown,
  pickLandmark,
  toTownBlock,
  townBlockLevel,
  townCardScore,
  townFootprint,
  townLitTiles,
  planTownStatues,
  townStatueCount,
  townTileOffsets,
  townVariant,
  type TownCardState,
  type TownDeckInput,
  type TownRegion,
} from '../src/domain/town';

function makeCards(
  spec: Array<
    Pick<TownCardState, 'learned' | 'score'> & {
      chapterId?: string | null;
      chapterName?: string | null;
    }
  >,
): TownCardState[] {
  return spec.map((card) => ({
    learned: card.learned,
    score: card.score,
    chapterId: card.chapterId ?? null,
    chapterName: card.chapterName ?? null,
  }));
}

/** 前 learned 张学过，学过的卡片统一给 score。 */
function uniformCards(
  cardCount: number,
  learnedCount: number,
  score = 0.5,
): TownCardState[] {
  return makeCards(
    Array.from({ length: cardCount }, (_, index) => ({
      learned: index < learnedCount,
      score: index < learnedCount ? score : 0,
    })),
  );
}

function deck(overrides: Partial<TownDeckInput> = {}): TownDeckInput {
  const cardCount = overrides.cardCount ?? 9;
  const learnedCount = overrides.learnedCount ?? 0;
  return {
    id: 'deck-a',
    name: '微积分',
    groupName: null,
    cardCount,
    learnedCount,
    dueCount: 0,
    newCount: 0,
    blocks: chunkTownBlocks(uniformCards(cardCount, learnedCount)),
    ...overrides,
  };
}

function bounds(region: TownRegion) {
  return {
    x1: region.centerX - region.plotWidth / 2,
    x2: region.centerX + region.plotWidth / 2,
    z1: region.centerZ - region.plotDepth / 2,
    z2: region.centerZ + region.plotDepth / 2,
  };
}

describe('townCardScore', () => {
  it('间隔 30 天算记牢，没学过是 0', () => {
    expect(townCardScore(0, false)).toBe(0);
    expect(townCardScore(30, false)).toBe(0);
    expect(townCardScore(0, true)).toBe(0);
    expect(townCardScore(15, true)).toBe(0.5);
    expect(townCardScore(30, true)).toBe(1);
    expect(townCardScore(120, true)).toBe(1);
    expect(townCardScore(Number.NaN, true)).toBe(0);
  });
});

describe('chunkTownBlocks', () => {
  it('没有章节时每 12 张一块，余数单独成块', () => {
    const blocks = chunkTownBlocks(uniformCards(25, 13));
    expect(blocks).toHaveLength(3);
    expect(blocks.map((block) => block.cardCount)).toEqual([12, 12, 1]);
  });

  it('有章节时按章节成块，并带上章节名', () => {
    const blocks = chunkTownBlocks(
      makeCards([
        { learned: true, score: 1, chapterId: 'c1', chapterName: '第一章' },
        { learned: true, score: 1, chapterId: 'c1', chapterName: '第一章' },
        { learned: true, score: 0, chapterId: 'c2', chapterName: '第二章' },
        { learned: true, score: 0, chapterId: 'c2', chapterName: '第二章' },
        { learned: true, score: 0, chapterId: 'c2', chapterName: '第二章' },
      ]),
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      cardCount: 2,
      learnedCount: 2,
      label: '第一章',
    });
    expect(blocks[0].score).toBeCloseTo(1);
    expect(blocks[1]).toMatchObject({
      cardCount: 3,
      learnedCount: 3,
      label: '第二章',
    });
    expect(blocks[1].score).toBeCloseTo(0);
  });

  it('章节块之间夹着的未分章节卡片按 12 张切', () => {
    const loose = Array.from({ length: 14 }, () => ({
      learned: true,
      score: 0.5,
      chapterId: null,
    }));
    const blocks = chunkTownBlocks(
      makeCards([...loose, { learned: true, score: 1, chapterId: 'c1' }]),
    );
    expect(blocks.map((block) => block.cardCount)).toEqual([12, 2, 1]);
  });

  it('块掌握分按块内平均，未学的卡片算 0', () => {
    const blocks = chunkTownBlocks(
      makeCards([
        { learned: true, score: 1 },
        { learned: true, score: 0.5 },
        { learned: false, score: 0 },
        { learned: false, score: 0 },
      ]),
    );
    expect(blocks[0].score).toBeCloseTo(0.375);
  });

  it('空卡组不产生内容块', () => {
    expect(chunkTownBlocks([])).toEqual([]);
  });
});

describe('townBlockLevel', () => {
  it('按块内掌握分分三档', () => {
    expect(townBlockLevel(0)).toBe(1);
    expect(townBlockLevel(0.33)).toBe(1);
    expect(townBlockLevel(0.34)).toBe(2);
    expect(townBlockLevel(0.66)).toBe(2);
    expect(townBlockLevel(0.67)).toBe(3);
    expect(townBlockLevel(1)).toBe(3);
  });

  it('toTownBlock 一块都没学过就不盖楼', () => {
    const unseen = toTownBlock({
      cardCount: 12,
      learnedCount: 0,
      score: 0,
      label: null,
    });
    expect(unseen.visible).toBe(false);
    expect(unseen.level).toBe(1);

    const half = toTownBlock({
      cardCount: 12,
      learnedCount: 6,
      score: 0.4,
      label: '第一章',
    });
    expect(half.visible).toBe(true);
    expect(half.learned).toBeCloseTo(0.5);
    expect(half.level).toBe(2);
  });
});

describe('townFootprint', () => {
  it('小卡组固定 3×3，之后随卡片数持续变大', () => {
    expect(townFootprint(1)).toEqual({ width: 3, depth: 3 });
    expect(townFootprint(9)).toEqual({ width: 3, depth: 3 });
    expect(townFootprint(10).width * townFootprint(10).depth).toBeGreaterThan(
      9,
    );
  });

  it('没有上限：卡越多地块越大', () => {
    const area = (cards: number) => {
      const size = townFootprint(cards);
      return size.width * size.depth;
    };
    expect(area(60)).toBeGreaterThan(area(20));
    expect(area(200)).toBeGreaterThan(area(60));
    expect(area(1000)).toBeGreaterThan(area(200));
  });
});

describe('townTileOffsets', () => {
  it('格数与地块面积一致', () => {
    expect(townTileOffsets(3, 3)).toHaveLength(9);
    expect(townTileOffsets(4, 3)).toHaveLength(12);
    expect(townTileOffsets(5, 4)).toHaveLength(20);
  });

  it('从中心向外排序，第一格离中心最近', () => {
    const tiles = townTileOffsets(5, 4);
    const nearest = Math.min(...tiles.map((tile) => tile.distance));
    expect(tiles[0].distance).toBe(nearest);
    for (let index = 1; index < tiles.length; index += 1) {
      expect(tiles[index].distance).toBeGreaterThanOrEqual(
        tiles[index - 1].distance,
      );
    }
  });
});

describe('townVariant', () => {
  it('同一 id 每次得到同一外观', () => {
    expect(townVariant('deck-a')).toBe(townVariant('deck-a'));
    expect(townVariant('deck-a')).toBeLessThan(4);
  });
});

describe('townLitTiles', () => {
  it('按已学比例点亮，最多等于地块格数', () => {
    expect(townLitTiles(0, 9, 9)).toBe(0);
    expect(townLitTiles(4, 9, 9)).toBe(4);
    expect(townLitTiles(9, 9, 9)).toBe(9);
    expect(townLitTiles(12, 9, 9)).toBe(9);
    expect(townLitTiles(0, 0, 9)).toBe(0);
    expect(townLitTiles(10, 40, 20)).toBe(5);
  });
});

describe('buildTownRoadBands', () => {
  it('单个技能系不修路', () => {
    const layout = layoutTown([deck({ id: 'a', cardCount: 12 })]);
    expect(buildTownRoadBands(layout)).toEqual([]);
  });

  it('横街和纵街都有，且不压在地块里', () => {
    const layout = layoutTown(
      ['a', 'b', 'c', 'd', 'e'].map((id) => deck({ id, cardCount: 12 })),
    );
    const bands = buildTownRoadBands(layout);
    expect(bands.length).toBeGreaterThan(0);
    expect(bands.some((band) => band.orientation === 'horizontal')).toBe(true);
    expect(bands.some((band) => band.orientation === 'vertical')).toBe(true);

    for (const band of bands) {
      for (const region of layout.regions) {
        const x1 = region.centerX - region.plotWidth / 2;
        const x2 = region.centerX + region.plotWidth / 2;
        const z1 = region.centerZ - region.plotDepth / 2;
        const z2 = region.centerZ + region.plotDepth / 2;
        const overlapsX = Math.min(band.x2, x2) > Math.max(band.x1, x1) + 0.001;
        const overlapsZ = Math.min(band.z2, z2) > Math.max(band.z1, z1) + 0.001;
        expect(overlapsX && overlapsZ).toBe(false);
      }
    }
  });

  it('纵街接到横街上', () => {
    const layout = layoutTown(
      ['a', 'b', 'c', 'd', 'e'].map((id) => deck({ id, cardCount: 12 })),
    );
    const bands = buildTownRoadBands(layout);
    const horizontals = bands.filter(
      (band) => band.orientation === 'horizontal',
    );
    const verticals = bands.filter((band) => band.orientation === 'vertical');
    expect(horizontals.length).toBeGreaterThan(0);
    expect(verticals.length).toBeGreaterThan(0);

    const joined = verticals.some((vertical) =>
      horizontals.some((horizontal) => {
        const zc = (horizontal.z1 + horizontal.z2) / 2;
        const xc = (vertical.x1 + vertical.x2) / 2;
        return (
          zc >= vertical.z1 - 0.001 &&
          zc <= vertical.z2 + 0.001 &&
          xc >= horizontal.x1 - 0.001 &&
          xc <= horizontal.x2 + 0.001
        );
      }),
    );
    expect(joined).toBe(true);
  });
});

describe('pickLandmark', () => {
  it('卡片够多且掌握最好的技能系拿到广场', () => {
    const layout = layoutTown([
      deck({ id: 'tiny', cardCount: 6, learnedCount: 6 }),
      deck({ id: 'big', cardCount: 48, learnedCount: 48 }),
      deck({ id: 'mid', cardCount: 24, learnedCount: 12 }),
    ]);
    expect(pickLandmark(layout.regions)).toBe('big');
  });

  it('没有合格技能系时不给广场', () => {
    const layout = layoutTown([deck({ id: 'small', cardCount: 6 })]);
    expect(pickLandmark(layout.regions)).toBeNull();
  });
});

describe('layoutTown', () => {
  it('没有卡片的技能系不上图', () => {
    const layout = layoutTown([
      deck({ id: 'a', cardCount: 0 }),
      deck({ id: 'b', cardCount: 3 }),
    ]);
    expect(layout.regions.map((region) => region.id)).toEqual(['b']);
    expect(layout.regions[0].plotWidth).toBe(3);
  });

  it('楼高只由块掌握分决定，没有技能系等级', () => {
    const layout = layoutTown([
      {
        id: 'mixed',
        name: '微积分',
        groupName: null,
        cardCount: 60,
        learnedCount: 48,
        dueCount: 0,
        newCount: 0,
        blocks: [
          { cardCount: 12, learnedCount: 12, score: 1, label: null },
          { cardCount: 12, learnedCount: 12, score: 0.5, label: null },
          { cardCount: 12, learnedCount: 12, score: 0.25, label: null },
          { cardCount: 12, learnedCount: 12, score: 0.05, label: null },
          { cardCount: 12, learnedCount: 0, score: 0, label: null },
        ],
      },
    ]);
    const [region] = layout.regions;
    expect(region.blocks.map((block) => block.visible)).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(region.blocks.map((block) => block.level)).toEqual([3, 2, 1, 1, 1]);
    // 整块地的饱和度是加权平均：(1 + 0.5 + 0.25 + 0.05) / 5。
    expect(region.mastery).toBeCloseTo(0.36);
  });

  it('地块尺寸跟着卡片数，不封顶', () => {
    const small = layoutTown([deck({ id: 'small', cardCount: 6 })]);
    const big = layoutTown([deck({ id: 'big', cardCount: 400 })]);
    expect(big.width).toBeGreaterThan(0);
    expect(big.regions[0].tileCount).toBeGreaterThan(
      small.regions[0].tileCount,
    );
  });

  it('逐行铺开，奇数行反向形成蛇形', () => {
    const layout = layoutTown(
      ['a', 'b', 'c', 'd', 'e'].map((id) => deck({ id, cardCount: 12 })),
    );
    const xs = layout.regions.map((region) => region.centerX);
    expect(xs[0]).toBeLessThan(xs[1]);
    expect(xs[2]).toBeGreaterThan(xs[3]);
  });

  it('地块之间不重叠，包围盒覆盖所有区域', () => {
    const layout = layoutTown([
      deck({ id: 'a', cardCount: 4 }),
      deck({ id: 'b', cardCount: 30 }),
      deck({ id: 'c', cardCount: 80 }),
      deck({ id: 'd', cardCount: 14 }),
    ]);

    for (let i = 0; i < layout.regions.length; i += 1) {
      for (let j = i + 1; j < layout.regions.length; j += 1) {
        const a = bounds(layout.regions[i]);
        const b = bounds(layout.regions[j]);
        const apart =
          a.x2 <= b.x1 || b.x2 <= a.x1 || a.z2 <= b.z1 || b.z2 <= a.z1;
        expect(apart).toBe(true);
      }
    }

    for (const region of layout.regions) {
      const box = bounds(region);
      expect(box.x1).toBeGreaterThanOrEqual(-layout.width / 2 - 0.001);
      expect(box.x2).toBeLessThanOrEqual(layout.width / 2 + 0.001);
      expect(box.z1).toBeGreaterThanOrEqual(-layout.depth / 2 - 0.001);
      expect(box.z2).toBeLessThanOrEqual(layout.depth / 2 + 0.001);
    }
  });

  it('已学率收敛到 0..1，点亮格数跟着面积走', () => {
    const layout = layoutTown([deck({ cardCount: 10, learnedCount: 6 })]);
    const [region] = layout.regions;
    expect(region.learned).toBeCloseTo(0.6);
    expect(region.tileCount).toBe(12);
    expect(region.litTiles).toBe(7);
  });
});

describe('townStatues', () => {
  it('掌握越好雕像越多', () => {
    expect(townStatueCount(0)).toBe(0);
    expect(townStatueCount(0.16)).toBe(1);
    expect(townStatueCount(0.4)).toBe(2);
    expect(townStatueCount(0.66)).toBe(3);
  });

  it('全镇合计最多 3 座，且角色不重复', () => {
    const plan = planTownStatues([
      { id: 'deck-java', mastery: 0.6 },
      { id: 'deck-english', mastery: 0.45 },
      { id: 'deck-flashcards', mastery: 0.44 },
      { id: 'deck-design', mastery: 0 },
    ]);
    const all = [...plan.values()].flat();
    expect(all.length).toBeLessThanOrEqual(3);
    expect(new Set(all).size).toBe(all.length);
    for (const statues of plan.values()) {
      expect(statues.length).toBeLessThanOrEqual(3);
    }
    expect(plan.get('deck-design')).toEqual([]);
  });

  it('掌握高的先分到雕像，同一份进度结果稳定', () => {
    const regions = [
      { id: 'low', mastery: 0.2 },
      { id: 'high', mastery: 0.9 },
    ];
    const first = planTownStatues(regions);
    const second = planTownStatues(regions);
    expect(first).toEqual(second);
    expect(first.get('high')).toHaveLength(3);
    expect(first.get('low')).toHaveLength(0);
    const all = [...first.values()].flat();
    expect(new Set(all).size).toBe(all.length);
  });
});
