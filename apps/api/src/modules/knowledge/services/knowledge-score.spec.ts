import { describe, it, expect } from 'vitest';
import { normalizeText, tokenize, keywordScore, cosine, fuse } from './knowledge-score';

describe('normalizeText', () => {
  it('小写化并压缩空白', () => {
    expect(normalizeText('  Cold Brew  咖啡液\n 成分  ')).toBe('cold brew 咖啡液 成分');
  });
});

describe('tokenize', () => {
  it('中文切 2-gram，单字保留 1-gram', () => {
    expect(tokenize('退货')).toContain('退货');
    expect(tokenize('退换货规则').slice().sort()).toEqual(['退换', '换货', '货规', '规则'].sort());
  });

  it('英文取整词并小写', () => {
    expect(tokenize('Cold-Brew SKU01')).toContain('cold-brew');
    expect(tokenize('Cold-Brew SKU01')).toContain('sku01');
  });

  it('去重', () => {
    expect(tokenize('退货 退货')).toHaveLength(1);
  });
});

describe('keywordScore', () => {
  const title = '七天无理由退换货规则';
  const body = '自签收之日起 7 天内可申请退换货，商品需保持完好。';

  it('标题命中得分高于正文命中', () => {
    const inTitle = keywordScore('退换货规则', title, body);
    const inBody = keywordScore('申请退换货', title, body);
    expect(inTitle).toBeGreaterThan(inBody);
  });

  it('query 整串被 title 包含时给满分', () => {
    expect(keywordScore('退换货规则', title, body)).toBe(1);
  });

  it('完全不相关 query 得 0', () => {
    expect(keywordScore('咖啡因含量', title, body)).toBe(0);
  });

  it('空 query 得 0', () => {
    expect(keywordScore('', title, body)).toBe(0);
  });
});

describe('cosine', () => {
  it('同向为 1，正交为 0', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
  });

  it('维度不等返回 0', () => {
    expect(cosine([1, 2], [1, 2, 3])).toBe(0);
  });

  it('空向量返回 0', () => {
    expect(cosine([], [])).toBe(0);
  });
});

describe('fuse', () => {
  it('向量缺失退化为纯关键词分', () => {
    expect(fuse(0.8, null)).toBe(0.8);
  });

  it('加权融合且负向量分截断为 0', () => {
    expect(fuse(1, 1)).toBeCloseTo(0.6 * 1 + 0.4 * 1);
    expect(fuse(1, -0.5)).toBeCloseTo(0.6);
  });
});
