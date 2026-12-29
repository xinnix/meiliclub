import { describe, expect, it, vi } from 'vitest';
import {
  RecommendationService,
  matchKeyword,
  rankProducts,
  type PersonalSignals,
  type ProductCandidate,
} from './recommendation.service';

/** 构造候选商品(字段与 PRODUCT_SELECT 对齐) */
function product(overrides: Partial<ProductCandidate> = {}): ProductCandidate {
  return {
    id: 'p1',
    name: '如故平衡霜',
    slug: 'balance-cream',
    shortDescription: '轻盈质地,一抹即化',
    coverImage: null,
    priceFen: 29900,
    originalPriceFen: null,
    billingCycle: 'ONE_TIME',
    features: [],
    category: '面霜',
    trialDays: null,
    createdAt: new Date('2026-01-01T00:00:00+08:00'),
    ...overrides,
  } as ProductCandidate;
}

function personal(overrides: Partial<PersonalSignals> = {}): PersonalSignals {
  return {
    repurchase: new Map(),
    cycleDays: 35,
    favorites: [],
    taboo: [],
    viewedSlugs: new Set(),
    ...overrides,
  };
}

function service(prisma: any, profile: any, settings: any) {
  return new RecommendationService(prisma, profile, settings);
}

describe('matchKeyword', () => {
  it('命中类目(大小写不敏感)', () => {
    expect(matchKeyword(['补水保湿'], { category: '面霜', name: 'x' })).toBeNull();
    expect(matchKeyword(['精华'], { category: '精华液', name: 'x' })?.trim()).toBe('精华');
  });

  it('命中品名,并返回原词', () => {
    expect(matchKeyword(['平衡'], { category: null, name: '如故平衡霜' })).toBe('平衡');
  });

  it('大小写不敏感+去空白', () => {
    expect(matchKeyword([' VC '], { category: 'vc精华', name: '' })).toBe(' VC ');
  });

  it('空词/无命中返回 null', () => {
    expect(matchKeyword([], { category: '面霜', name: 'x' })).toBeNull();
    expect(matchKeyword(['   '], { category: '面霜', name: 'x' })).toBeNull();
  });
});

describe('rankProducts', () => {
  const NOW = new Date('2026-11-12T12:00:00+08:00');

  it('REPURCHASE:窗口内(≥cycleDays-7)命中且优先级最高', () => {
    const confirmedAt = new Date(NOW.getTime() - 30 * 24 * 3600 * 1000); // 第 31 天 ≥ 35-7
    const p = product({ id: 'p1', slug: 'a' });
    const ranked = rankProducts([p], {
      now: NOW,
      take: 6,
      personal: personal({ repurchase: new Map([['p1', confirmedAt]]) }),
      hotSold: new Map(),
    });
    expect(ranked[0].reason?.type).toBe('REPURCHASE');
    expect(ranked[0].reason?.text).toContain('10 月'); // 2026-10-13 确认 → 10 月? 见下
  });

  it('REPURCHASE:窗口外(近期刚买)不命中', () => {
    const confirmedAt = new Date(NOW.getTime() - 5 * 24 * 3600 * 1000);
    const p = product({ id: 'p1', slug: 'a' });
    const ranked = rankProducts([p], {
      now: NOW,
      take: 6,
      personal: personal({ repurchase: new Map([['p1', confirmedAt]]) }),
      hotSold: new Map(),
    });
    expect(ranked[0].reason?.type).not.toBe('REPURCHASE');
  });

  it('优先级:PREFERENCE > VIEWED', () => {
    const p = product({ id: 'p1', slug: 'a', category: '精华' });
    const ranked = rankProducts([p], {
      now: NOW,
      take: 6,
      personal: personal({ favorites: ['精华'], viewedSlugs: new Set(['a']) }),
      hotSold: new Map(),
    });
    expect(ranked[0].reason?.type).toBe('PREFERENCE');
  });

  it('taboo 命中的商品被排除', () => {
    const p1 = product({ id: 'p1', slug: 'a', category: '香氛' });
    const p2 = product({ id: 'p2', slug: 'b' });
    const ranked = rankProducts([p1, p2], {
      now: NOW,
      take: 6,
      personal: personal({ taboo: ['香氛'] }),
      hotSold: new Map(),
    });
    expect(ranked.map((r) => r.id)).toEqual(['p2']);
  });

  it('匿名:taboo 不生效,只走通用池', () => {
    const p1 = product({ id: 'p1', slug: 'a', category: '香氛' });
    const p2 = product({ id: 'p2', slug: 'b' });
    const ranked = rankProducts([p1, p2], {
      now: NOW,
      take: 6,
      personal: null,
      hotSold: new Map(),
    });
    expect(ranked.length).toBe(2);
  });

  it('HOT:件数≥3 命中,件数不足不命中', () => {
    const p1 = product({ id: 'p1', slug: 'a', createdAt: new Date('2026-01-01') });
    const p2 = product({ id: 'p2', slug: 'b', createdAt: new Date('2026-01-01') });
    const ranked = rankProducts([p1, p2], {
      now: NOW,
      take: 6,
      personal: null,
      hotSold: new Map([['p1', 3]]),
    });
    expect(ranked[0].reason?.type).toBe('HOT');
    expect(ranked[0].reason?.text).toContain('3 件');
    expect(ranked[1].reason?.type).toBe('FEATURED'); // index 1 < 3
  });

  it('NEW:30 天内命中', () => {
    const p = product({
      id: 'p1',
      slug: 'a',
      createdAt: new Date(NOW.getTime() - 10 * 24 * 3600 * 1000),
    });
    const ranked = rankProducts([p], { now: NOW, take: 6, personal: null, hotSold: new Map() });
    expect(ranked[0].reason?.type).toBe('NEW');
  });

  it('FEATURED:仅 sort 前 3,其后 reason=null 回落卖点', () => {
    const ps = [
      product({ id: 'p1', slug: 'a', createdAt: new Date('2026-01-01') }),
      product({ id: 'p2', slug: 'b', createdAt: new Date('2026-01-01') }),
      product({ id: 'p3', slug: 'c', createdAt: new Date('2026-01-01') }),
      product({ id: 'p4', slug: 'd', createdAt: new Date('2026-01-01') }),
    ];
    const ranked = rankProducts(ps, { now: NOW, take: 6, personal: null, hotSold: new Map() });
    expect(ranked.slice(0, 3).map((r) => r.reason?.type)).toEqual([
      'FEATURED',
      'FEATURED',
      'FEATURED',
    ]);
    expect(ranked[3].reason).toBeNull();
  });

  it('排序:个人化 > HOT > NEW > FEATURED > null', () => {
    const now30 = new Date(NOW.getTime() - 10 * 24 * 3600 * 1000);
    const ps = [
      product({ id: 'a', slug: 'a', name: '普通老品', createdAt: new Date('2026-01-01') }),
      product({ id: 'b', slug: 'b', name: '热销品', createdAt: new Date('2026-01-01') }),
      product({ id: 'c', slug: 'c', name: '新品', createdAt: now30 }),
      product({
        id: 'd',
        slug: 'd',
        name: '偏好命中',
        category: '精华',
        createdAt: new Date('2026-01-01'),
      }),
    ];
    const ranked = rankProducts(ps, {
      now: NOW,
      take: 6,
      personal: personal({ favorites: ['精华'] }),
      hotSold: new Map([['b', 5]]),
    });
    expect(ranked.map((r) => r.id)).toEqual(['d', 'b', 'c', 'a']);
    expect(ranked[0].reason?.type).toBe('PREFERENCE');
    expect(ranked[1].reason?.type).toBe('HOT');
    expect(ranked[2].reason?.type).toBe('NEW');
    expect(ranked[3].reason?.type).toBe('FEATURED');
  });

  it('take 截断', () => {
    const ps = Array.from({ length: 8 }, (_, i) =>
      product({ id: `p${i}`, slug: `s${i}`, createdAt: new Date('2026-01-01') }),
    );
    const ranked = rankProducts(ps, { now: NOW, take: 6, personal: null, hotSold: new Map() });
    expect(ranked.length).toBe(6);
  });
});

describe('RecommendationService', () => {
  const NOW = new Date('2026-11-12T12:00:00+08:00');

  function buildService(opts: {
    products?: ProductCandidate[];
    profile?: any;
    settingsGet?: (key: string) => string | undefined;
    groupBy?: any;
    events?: any[];
    orders?: any[];
    findManyThrows?: boolean;
  }) {
    const prisma: any = {
      product: { findMany: vi.fn(async () => opts.products ?? []) },
      orderItem: { groupBy: opts.groupBy ?? vi.fn(async () => []) },
      event: { findMany: vi.fn(async () => opts.events ?? []) },
      order: { findMany: vi.fn(async () => opts.orders ?? []) },
    };
    const profileService = {
      get: vi.fn(async () => opts.profile ?? { aiPersonalization: true, preferences: null }),
    };
    const settings = { get: opts.settingsGet ?? (() => undefined) };
    return service(prisma, profileService, settings);
  }

  it('营销辅助品与仅展示分类商品不进候选池：where 带 marketingOnly:false + 排除 displayOnly', async () => {
    const svc = buildService({ products: [] });
    await svc.getRecommendations(null, 6);
    const findMany = (svc as any).prisma.product.findMany;
    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      status: 'ACTIVE',
      deletedAt: null,
      marketingOnly: false,
    });
    expect(where.OR).toEqual([
      { categoryRef: { is: null } },
      { categoryRef: { is: { displayOnly: false } } },
    ]);
  });

  it('匿名:不出个人化理由,只走通用池', async () => {
    const p = product({
      id: 'p1',
      slug: 'a',
      // getRecommendations 内部取真实时钟，createdAt 用相对值防日期腐烂（固定 NOW 常量会随真实日期漂出 NEW 窗口）
      createdAt: new Date(Date.now() - 10 * 24 * 3600 * 1000),
    });
    const svc = buildService({ products: [p] });
    const ranked = await svc.getRecommendations(null, 6);
    expect(ranked[0].reason?.type).toBe('NEW');
  });

  it('aiPersonalization=false:个人化信号整体弃用,降级通用池', async () => {
    const p = product({ id: 'p1', slug: 'a', category: '精华', createdAt: new Date('2026-01-01') });
    const svc = buildService({
      products: [p],
      profile: { aiPersonalization: false, preferences: { favorites: ['精华'], taboo: [] } },
    });
    const ranked = await svc.getRecommendations('u1', 6);
    expect(ranked[0].reason?.type).not.toBe('PREFERENCE');
    expect(ranked[0].reason?.type).toBe('FEATURED');
  });

  it('登录+偏好命中:出 PREFERENCE 理由', async () => {
    const p = product({ id: 'p1', slug: 'a', category: '精华', createdAt: new Date('2026-01-01') });
    const svc = buildService({
      products: [p],
      profile: { aiPersonalization: true, preferences: { favorites: ['精华'], taboo: [] } },
    });
    const ranked = await svc.getRecommendations('u1', 6);
    expect(ranked[0].reason?.type).toBe('PREFERENCE');
  });

  it('热销聚合失败:静默降级为空,首页不炸', async () => {
    const p = product({ id: 'p1', slug: 'a', createdAt: new Date('2026-01-01') });
    const svc = buildService({
      products: [p],
      groupBy: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    const ranked = await svc.getRecommendations(null, 6);
    expect(ranked[0].reason?.type).toBe('FEATURED');
  });

  it('profile 读取失败:个人化降级,通用理由照常', async () => {
    const p = product({ id: 'p1', slug: 'a', createdAt: new Date('2026-01-01') });
    const prisma: any = {
      product: { findMany: vi.fn(async () => [p]) },
      orderItem: { groupBy: vi.fn(async () => []) },
      event: { findMany: vi.fn(async () => []) },
      order: { findMany: vi.fn(async () => []) },
    };
    const profileService = {
      get: vi.fn(async () => {
        throw new Error('boom');
      }),
    };
    const svc = service(prisma, profileService, { get: () => undefined });
    const ranked = await svc.getRecommendations('u1', 6);
    expect(ranked[0].reason?.type).toBe('FEATURED');
  });

  it('浏览信号:payload.slug 安全读取,命中 VIEWED', async () => {
    const p = product({ id: 'p1', slug: 'a', createdAt: new Date('2026-01-01') });
    const svc = buildService({
      products: [p],
      profile: { aiPersonalization: true, preferences: null },
      events: [{ payload: { slug: 'a' } }],
    });
    const ranked = await svc.getRecommendations('u1', 6);
    expect(ranked[0].reason?.type).toBe('VIEWED');
  });

  it('平台参数 0:复购信号关闭', async () => {
    const confirmedAt = new Date(NOW.getTime() - 30 * 24 * 3600 * 1000);
    const p = product({ id: 'p1', slug: 'a', createdAt: new Date('2026-01-01') });
    const svc = buildService({
      products: [p],
      profile: { aiPersonalization: true, preferences: null },
      orders: [{ productId: 'p1', confirmedAt, items: [] }],
      settingsGet: () => '0',
    });
    const ranked = await svc.getRecommendations('u1', 6);
    expect(ranked[0].reason?.type).not.toBe('REPURCHASE');
    expect(ranked[0].reason?.type).toBe('FEATURED');
  });

  it('回购信号:存量单 Order.productId 回落命中', async () => {
    const confirmedAt = new Date(NOW.getTime() - 30 * 24 * 3600 * 1000);
    const p = product({ id: 'p1', slug: 'a', createdAt: new Date('2026-01-01') });
    const svc = buildService({
      products: [p],
      profile: { aiPersonalization: true, preferences: null },
      orders: [{ productId: 'p1', confirmedAt, items: [] }],
    });
    const ranked = await svc.getRecommendations('u1', 6);
    expect(ranked[0].reason?.type).toBe('REPURCHASE');
    expect(ranked[0].reason?.text).toContain('10 月');
  });
});
