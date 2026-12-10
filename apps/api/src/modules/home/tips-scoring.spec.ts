import { describe, expect, it } from 'vitest';
import { HOME_TIPS_POOL_SIZE, scoreTips, seasonOf, type SkinTipRow } from './tips-scoring';

const row = (overrides: Partial<SkinTipRow> & { id: string; content: string }): SkinTipRow => ({
  skinTypes: [],
  seasons: [],
  tags: [],
  sort: 0,
  ...overrides,
});

const SIGNALS = {
  skinType: '干性',
  season: 'WINTER' as const,
  favorites: ['补水保湿'],
  taboo: ['香精'],
};

describe('seasonOf', () => {
  it('按月份映射四季', () => {
    expect(seasonOf(new Date('2026-03-01'))).toBe('SPRING');
    expect(seasonOf(new Date('2026-06-30'))).toBe('SUMMER');
    expect(seasonOf(new Date('2026-10-15'))).toBe('AUTUMN');
    expect(seasonOf(new Date('2026-12-10'))).toBe('WINTER');
    expect(seasonOf(new Date('2026-01-01'))).toBe('WINTER');
  });
});

describe('scoreTips', () => {
  it('肤质命中 +2、季节命中 +1、favorites 命中 +2，按分数降序', () => {
    const items = scoreTips(
      [
        row({ id: 'a', content: '通用句' }), // 0
        row({ id: 'b', content: '季节句', seasons: ['WINTER'] }), // 1
        row({ id: 'c', content: '肤质句', skinTypes: ['干性'] }), // 2
        row({
          id: 'd',
          content: '全中句',
          skinTypes: ['干性'],
          seasons: ['WINTER'],
          tags: ['补水保湿'],
        }), // 5
      ],
      SIGNALS,
    );
    expect(items.map((i) => i.id)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('空数组=通用（0 分）仍可入池，排在命中条之后', () => {
    const items = scoreTips(
      [row({ id: 'u', content: '通用' }), row({ id: 'h', content: '命中', skinTypes: ['干性'] })],
      SIGNALS,
    );
    expect(items.map((i) => i.id)).toEqual(['h', 'u']);
  });

  it('tags ∩ taboo 一票排除', () => {
    const items = scoreTips(
      [
        row({ id: 'bad', content: '含禁忌', tags: ['香氛', '香精'] }),
        row({ id: 'good', content: '干净句' }),
      ],
      SIGNALS,
    );
    expect(items.map((i) => i.id)).toEqual(['good']);
  });

  it('无测肤报告（skinType=null）肤质维度不加分也不报错', () => {
    const items = scoreTips(
      [row({ id: 'a', content: '肤质句', skinTypes: ['干性'] }), row({ id: 'b', content: '通用' })],
      { ...SIGNALS, skinType: null },
    );
    // 两句同为 0 分（skinType=null 肤质维度不参与），按 sort/id 稳定序
    expect(items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('同分按 sort 升序稳定，再按 id 兜底', () => {
    const items = scoreTips(
      [
        row({ id: 'x', content: '晚入库', sort: 2 }),
        row({ id: 'y', content: '早入库', sort: 1 }),
        row({ id: 'z', content: '同sort', sort: 2 }),
      ],
      SIGNALS,
    );
    // y(0,sort1) < x(0,sort2,id x<z)
    expect(items.map((i) => i.id)).toEqual(['y', 'x', 'z']);
  });

  it('重复 content 只保留一条（去重，先到先得）', () => {
    const items = scoreTips(
      [
        row({ id: 'a', content: '同一句' }),
        row({ id: 'b', content: '同一句' }),
        row({ id: 'c', content: '另一句' }),
      ],
      SIGNALS,
    );
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.id)).toEqual(['a', 'c']);
  });

  it('池大小上限 8 条；不足 8 全量返回', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      row({ id: `t${i}`, content: `句子${i}`, sort: i }),
    );
    expect(scoreTips(many, SIGNALS)).toHaveLength(HOME_TIPS_POOL_SIZE);
    expect(scoreTips(many.slice(0, 3), SIGNALS)).toHaveLength(3);
  });

  it('空池返回空数组', () => {
    expect(scoreTips([], SIGNALS)).toEqual([]);
    expect(scoreTips([row({ id: 'a', content: '被排除', tags: ['香精'] })], SIGNALS)).toEqual([]);
  });
});
