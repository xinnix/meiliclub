import { describe, expect, it } from 'vitest';
import { aggregateTags, applyTagWhere } from './contact-tag.router';

const rows = [
  {
    tags: [
      { name: '首购新客', source: 'BEHAVIOR', at: '2026-09-20T10:00:00Z' },
      { name: 'VIP', source: 'MANUAL', at: '2026-09-26T10:00:00Z' },
    ],
  },
  {
    tags: [
      { name: 'VIP', source: 'MANUAL', at: '2026-09-25T10:00:00Z' },
      { name: 'VIP', source: 'MANUAL', at: '2026-09-27T10:00:00Z' }, // 同客户同名重复，customers 只计一次
    ],
  },
  { tags: [{ name: '来自包裹卡', source: 'LIVECODE', refId: 'lc1', at: '2026-09-13T10:00:00Z' }] },
  { tags: [] },
];

describe('aggregateTags', () => {
  it('按标签名聚合：来源去重、客户数去重、取最新 at', () => {
    const agg = aggregateTags(rows);

    const vip = agg.find((t) => t.name === 'VIP')!;
    expect(vip.customers).toBe(2);
    expect(vip.sources).toEqual(['MANUAL']);
    expect(vip.latestAt).toBe('2026-09-27T10:00:00Z');

    expect(agg.find((t) => t.name === '首购新客')!.customers).toBe(1);
    expect(agg.find((t) => t.name === '来自包裹卡')!.sources).toEqual(['LIVECODE']);
  });

  it('同名多来源合并进 sources', () => {
    const agg = aggregateTags([
      { tags: [{ name: 'X', source: 'MANUAL', at: '2026-09-01T00:00:00Z' }] },
      { tags: [{ name: 'X', source: 'BEHAVIOR', at: '2026-09-02T00:00:00Z' }] },
    ]);
    const x = agg.find((t) => t.name === 'X')!;
    expect(x.sources).toEqual(['MANUAL', 'BEHAVIOR']);
    expect(x.customers).toBe(2);
  });

  it('按客户数倒序排列', () => {
    const agg = aggregateTags(rows);
    expect(agg[0].name).toBe('VIP');
  });
});

describe('applyTagWhere', () => {
  const agg = aggregateTags(rows);

  it('name.contains 大小写不敏感', () => {
    expect(applyTagWhere(agg, { name: { contains: 'vip' } })).toHaveLength(1);
  });

  it('source 精确过滤（sources 含该来源即命中）', () => {
    expect(applyTagWhere(agg, { source: 'MANUAL' }).map((t) => t.name)).toEqual(['VIP']);
    expect(applyTagWhere(agg, { source: 'LIVECODE' }).map((t) => t.name)).toEqual(['来自包裹卡']);
  });
});
