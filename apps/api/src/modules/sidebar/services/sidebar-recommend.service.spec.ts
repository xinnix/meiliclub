import { describe, expect, it } from 'vitest';
import { SidebarRecommendService } from './sidebar-recommend.service';

const DAY = 86_400_000;
const now = Date.now();

/** 构造 getProfile 输入的最小形状（推荐引擎只消费 orders/tags/memories） */
function profile(overrides: { orders?: any[]; tags?: any[]; memories?: any[] } = {}) {
  return {
    getProfile: async () => ({
      contact: { id: 'c1' },
      orders: overrides.orders ?? [],
      tags: overrides.tags ?? [],
      memories: overrides.memories ?? [],
    }),
  } as any;
}

const products = [
  { id: 'p1', name: '神经酰胺精华', priceFen: 15900, slug: 's1', category: '精华' },
  { id: 'p2', name: '氨基酸洁颜蜜', priceFen: 6900, slug: 's2', category: '洁面' },
  { id: 'p3', name: '防晒乳', priceFen: 9900, slug: 's3', category: '防晒' },
  { id: 'p4', name: '修护面霜', priceFen: 25900, slug: 's4', category: '精华' },
];

const templates = (overrides: Record<string, number | null> = {}) =>
  [
    {
      id: 't1',
      name: '精华券',
      validDays: 7,
      totalCount: 100,
      issuedCount: 10,
      remaining: 90,
      product: { id: 'p1', name: '神经酰胺精华', priceFen: 15900, coverImage: null },
    },
    {
      id: 't2',
      name: '洁面券',
      validDays: 7,
      totalCount: 100,
      issuedCount: 100,
      remaining: 0,
      product: { id: 'p2', name: '氨基酸洁颜蜜', priceFen: 6900, coverImage: null },
    },
    {
      id: 't3',
      name: '防晒券',
      validDays: 7,
      totalCount: null,
      issuedCount: 3,
      remaining: null,
      product: { id: 'p3', name: '防晒乳', priceFen: 9900, coverImage: null },
    },
  ].map((t) => ({ ...t, remaining: t.id in overrides ? (overrides as any)[t.id] : t.remaining }));

function makeService(p: any, templateList = templates()) {
  return new SidebarRecommendService(
    p,
    { listProducts: async () => products } as any,
    { listTemplates: async () => templateList } as any,
    { listPendingSuggestionsByExternalUserId: async () => [] } as any,
  );
}

const member = { userId: 'u', corpId: 'c' };

describe('SidebarRecommendService', () => {
  it('偏好品类命中：top1 品类产品得分最高且理由正确', async () => {
    const svc = makeService(
      profile({
        orders: [
          {
            status: 'COMPLETED',
            category: '精华',
            productId: 'other',
            paidAt: new Date(now - 10 * DAY),
          },
          { status: 'PAID', category: '洁面', productId: 'p2', paidAt: new Date(now - 5 * DAY) },
        ],
      }),
    );
    const r = await svc.recommendFor('wm_x', member);

    const top = r.products[0];
    expect(top.score).toBeGreaterThanOrEqual(30);
    expect(top.reasons.join()).toContain('偏好精华');
    // 同品类第二件也吃到品类分（top1=精华：p1/p4 同分，都在前列）
    const ids = r.products.map((x) => x.product.id);
    expect(ids.slice(0, 2).sort()).toEqual(['p1', 'p4'].sort());
  });

  it('CYCLE 复购周期到期：该品类上次支付距今 ≥ 周期×0.8 时命中，解析失败跳过', async () => {
    const svc = makeService(
      profile({
        orders: [
          { status: 'PAID', category: '精华', productId: 'p1', paidAt: new Date(now - 40 * DAY) },
        ],
        memories: [{ type: 'CYCLE', subject: '精华', content: '精华大概 45 天用完一瓶' }],
      }),
    );
    const r = await svc.recommendFor('wm_x', member);
    const p1 = r.products.find((x) => x.product.id === 'p1')!;
    // S2(25) + S1(30) 品类唯一即 top1
    expect(p1.score).toBeGreaterThanOrEqual(55);
    expect(p1.reasons.join()).toContain('按周期该补货了');

    // 周期解析失败 ⇒ S2 不触发
    const svc2 = makeService(
      profile({
        orders: [
          { status: 'PAID', category: '精华', productId: 'p1', paidAt: new Date(now - 40 * DAY) },
        ],
        memories: [{ type: 'CYCLE', subject: '精华', content: '用得挺快' }],
      }),
    );
    const r2 = await svc2.recommendFor('wm_x', member);
    const p1b = r2.products.find((x) => x.product.id === 'p1')!;
    expect(p1b.reasons.join()).not.toContain('补货');
  });

  it('券推荐：关联产品 ∈ top5 理由跟随；remaining=0 剔除；无关联不硬塞', async () => {
    const svc = makeService(
      profile({
        orders: [
          { status: 'PAID', category: '精华', productId: 'p1', paidAt: new Date(now - 3 * DAY) },
        ],
      }),
    );
    const r = await svc.recommendFor('wm_x', member);

    const ids = r.coupons.map((c) => c.template.id);
    expect(ids).toContain('t1'); // 关联 p1 ∈ top5
    expect(ids).not.toContain('t2'); // remaining=0 剔除
    const t1 = r.coupons.find((c) => c.template.id === 't1')!;
    expect(t1.reason).toContain('可发兑换卡');
    expect(r.coupons.length).toBeLessThanOrEqual(3);
  });

  it('零信号新客：带券品吃 S3 券分，其余走兜底「在售好物」，top5 不开天窗', async () => {
    const svc = makeService(profile({}));
    const r = await svc.recommendFor('wm_x', member);

    expect(r.products).toHaveLength(4);
    const p1 = r.products.find((x) => x.product.id === 'p1')!;
    expect(p1.reasons).toContain('有专属优惠可领'); // 新客也推带券品（转化助推）
    const p4 = r.products.find((x) => x.product.id === 'p4')!;
    expect(p4.reasons).toEqual(['在售好物']); // 无任何信号 → 兜底
    expect(p4.score).toBeLessThan(5);
  });

  it('高客单价标签 × 高价品加分', async () => {
    const svc = makeService(
      profile({
        tags: [{ name: '高客单价', source: 'BEHAVIOR', at: '2026-10-01' }],
      }),
    );
    const r = await svc.recommendFor('wm_x', member);
    const p4 = r.products.find((x) => x.product.id === 'p4')!;
    const p2 = r.products.find((x) => x.product.id === 'p2')!;
    expect(p4.score).toBeGreaterThan(p2.score);
    expect(p4.reasons).toContain('符合您的品质档位');
  });
});
