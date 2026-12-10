import { describe, expect, it, vi } from 'vitest';
import {
  computeRevenueTrend,
  computeProductSalesRank,
  computeInsightBoard,
  computeAttributedStoreRevenue,
} from './insight-agg';

// 固定 now = 2026-10-24T06:00:00Z（UTC+8 10-24 14:00）
const NOW = new Date('2026-10-24T06:00:00Z');

function makePrisma() {
  return {
    order: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _sum: { totalAmountFen: null } }),
    },
    orderItem: { groupBy: vi.fn().mockResolvedValue([]) },
    product: { findMany: vi.fn().mockResolvedValue([]) },
    store: { findMany: vi.fn().mockResolvedValue([]) },
    contact: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    externalOrder: {
      aggregate: vi.fn().mockResolvedValue({ _sum: { paidAmountFen: null }, _count: { _all: 0 } }),
    },
    conversationSession: { count: vi.fn().mockResolvedValue(0) },
    copilotTask: { count: vi.fn().mockResolvedValue(0) },
  };
}

describe('computeRevenueTrend', () => {
  it('逐日分桶（UTC+8）+ 营收口径过滤 0 元兑换单金额', async () => {
    const prisma = makePrisma();
    prisma.order.findMany.mockResolvedValue([
      { createdAt: new Date('2026-10-24T02:00:00Z'), totalAmountFen: 10000, source: 'MINIAPP' },
      { createdAt: new Date('2026-10-23T16:30:00Z'), totalAmountFen: 5000, source: 'STORE' },
      // 0 元兑换单：orders 计数但不进营收金额
      { createdAt: new Date('2026-10-24T03:00:00Z'), totalAmountFen: 0, source: 'POINTS_REDEEM' },
    ]);
    const r = await computeRevenueTrend(
      prisma as any,
      new Date(NOW.getTime() - 7 * 86_400_000),
      NOW,
      {
        revenueSourceFiltered: false,
      },
    );
    // 10-23 桶：STORE 单按 UTC+8 落 10-24 00:30 → 归 10-24 桶
    expect(r.series).toHaveLength(8);
    expect(r.series[7].orders).toBe(3);
    expect(r.series[7].revenueFen).toBe(15000);
    expect(r.totalRevenueFen).toBe(15000);
    expect(r.totalOrders).toBe(3);
    expect(r.bySource.find((s) => s.source === 'STORE')?.revenueFen).toBe(5000);
    expect(r.bySource.find((s) => s.source === 'POINTS_REDEEM')).toBeUndefined();
    // 兑换源不进来源堆叠
    expect((r.bySourceDaily[7] as Record<string, unknown>).POINTS_REDEEM).toBeUndefined();
  });

  it('revenueSourceFiltered=true 时 where 带 source 白名单', async () => {
    const prisma = makePrisma();
    const r = await computeRevenueTrend(
      prisma as any,
      new Date(NOW.getTime() - 7 * 86_400_000),
      NOW,
      {
        revenueSourceFiltered: true,
      },
    );
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          source: { in: ['KF_SESSION', 'MINIAPP', 'ADMIN_MANUAL', 'STORE'] },
        }),
      }),
    );
  });
});

describe('computeProductSalesRank', () => {
  it('双源合并（明细行 + 存量单）按件数降序，补商品名', async () => {
    const prisma = makePrisma();
    prisma.orderItem.groupBy.mockResolvedValue([
      { productId: 'p1', _count: { _all: 4 }, _sum: { totalAmountFen: 40000 } },
      { source2: 1, productId: 'p2', _count: { _all: 3 }, _sum: { totalAmountFen: 9000 } },
    ]);
    prisma.order.groupBy.mockResolvedValue([
      { productId: 'p1', _count: { _all: 1 }, _sum: { totalAmountFen: 10000 } },
    ]);
    prisma.product.findMany.mockResolvedValue([
      { id: 'p1', name: '净水器', category: '家电', priceFen: 10000 },
      { id: 'p2', name: '体脂秤', category: '健康', priceFen: 3000 },
    ]);
    const r = await computeProductSalesRank(prisma as any, NOW, NOW, { limit: 10 });
    expect(r.items[0]).toMatchObject({ rank: 1, productName: '净水器', orderCount: 5 });
    expect(r.items[0].revenueFen).toBe(50000);
    expect(r.items[1]).toMatchObject({ rank: 2, productName: '体脂秤', orderCount: 3 });
  });

  it('storeId 过滤穿透两个 groupBy', async () => {
    const prisma = makePrisma();
    await computeProductSalesRank(prisma as any, NOW, NOW, { limit: 10, storeId: 's1' });
    const itemWhere = prisma.orderItem.groupBy.mock.calls[0][0].where.order;
    expect(itemWhere.storeId).toBe('s1');
    const legacyWhere = prisma.order.groupBy.mock.calls[0][0].where;
    expect(legacyWhere.storeId).toBe('s1');
  });
});

describe('computeInsightBoard', () => {
  it('一次聚合返回完整形状：KPI + 各维度，客单价=营收/订单数', async () => {
    const prisma = makePrisma();
    prisma.order.findMany.mockResolvedValue([
      { createdAt: new Date('2026-10-24T02:00:00Z'), totalAmountFen: 20000, source: 'STORE' },
      { createdAt: new Date('2026-10-24T02:10:00Z'), totalAmountFen: 20000, source: 'STORE' },
      { createdAt: new Date('2026-10-24T02:20:00Z'), totalAmountFen: 5000, source: 'MINIAPP' },
    ]);
    prisma.externalOrder.aggregate.mockResolvedValue({
      _sum: { paidAmountFen: 3000 },
      _count: { _all: 2 },
    });
    prisma.order.groupBy.mockResolvedValue([
      { storeId: 's1', _count: { _all: 2 }, _sum: { totalAmountFen: 40000 } },
    ]);
    prisma.store.findMany.mockResolvedValue([{ id: 's1', name: '湖畔店' }]);

    // 按真实调用方语义传排他 until（= UTC+8 10-25 00:00，即 10-24 本地日结束）：序列含今天 8 桶
    const r = await computeInsightBoard(
      prisma as any,
      new Date('2026-10-17T16:00:00Z'),
      new Date('2026-10-24T16:00:00Z'),
      {},
    );
    expect(r.kpi).toMatchObject({
      revenueFen: 45000,
      orders: 3,
      avgOrderFen: 15000,
      externalGmvFen: 3000,
      externalRedeemed: 2,
    });
    expect(r.storeBreakdown.items[0]).toMatchObject({
      storeName: '湖畔店',
      orderCount: 2,
      revenueFen: 40000,
    });
    // 7 天排他窗口（10-18 ~ 10-24 含今天）= 7 个自然日桶
    expect(r.revenueTrend.series).toHaveLength(7);
    expect(r.customerGrowth.series).toHaveLength(7);
  });
});

describe('computeAttributedStoreRevenue（门店健康度归因口径，拍板 3）', () => {
  // 与既有 makePrisma 不同：归因还要 channelBinding.findMany
  function makeAggPrisma() {
    const prisma: any = makePrisma();
    prisma.channelBinding = { findMany: vi.fn().mockResolvedValue([]) };
    return prisma;
  }
  const SINCE = new Date('2026-12-08T16:00:00Z'); // UTC+8 12-09 00:00
  const UNTIL = new Date('2026-12-09T16:00:00Z'); // UTC+8 12-10 00:00（排他）

  it('直归店单归店；兑换源（0 元单）不进归因口径', async () => {
    const prisma = makeAggPrisma();
    prisma.order.findMany.mockResolvedValue([
      { storeId: 's1', userId: null, totalAmountFen: 10000 },
      { storeId: 's1', userId: 'u1', totalAmountFen: 5000 },
      { storeId: 's2', userId: null, totalAmountFen: 3000 },
      // 兑换单在 REVENUE_ORDER_SOURCES 之外，函数 where 已过滤——此处造脏数据验证其不被消费不可行，
      // 只验 where 收口：
    ]);
    const r = await computeAttributedStoreRevenue(prisma as any, SINCE, UNTIL);
    expect(r.byStore.get('s1')).toEqual({ revenueFen: 15000, orders: 2 });
    expect(r.byStore.get('s2')).toEqual({ revenueFen: 3000, orders: 1 });
    expect(r.unattributed).toEqual({ revenueFen: 0, orders: 0 });
    expect(r.total).toEqual({ revenueFen: 18000, orders: 3 });
    // 营收口径白名单收在 where（PAID_LIKE × REVENUE_ORDER_SOURCES）
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ['PAID', 'SHIPPED', 'COMPLETED'] },
          source: { in: ['KF_SESSION', 'MINIAPP', 'ADMIN_MANUAL', 'STORE'] },
          createdAt: { gte: SINCE, lt: UNTIL },
        }),
      }),
    );
  });

  it('无 storeId 的线上单按下单人当前 ACTIVE ChannelBinding.storeId 归因', async () => {
    const prisma = makeAggPrisma();
    prisma.order.findMany.mockResolvedValue([
      { storeId: null, userId: 'u1', totalAmountFen: 7000 },
      { storeId: null, userId: 'u2', totalAmountFen: 2000 },
    ]);
    prisma.channelBinding.findMany.mockResolvedValue([
      { userId: 'u1', storeId: 's1' }, // u1 有 ACTIVE 绑定
      // u2 无绑定 → unattributed
    ]);
    const r = await computeAttributedStoreRevenue(prisma as any, SINCE, UNTIL);
    expect(r.byStore.get('s1')).toEqual({ revenueFen: 7000, orders: 1 });
    expect(r.unattributed).toEqual({ revenueFen: 2000, orders: 1 });
    expect(prisma.channelBinding.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'ACTIVE', storeId: { not: null } }),
      }),
    );
  });

  it('无双计：即便脏数据出现同人两条 ACTIVE 绑定也只归一店；userId 缺失的单不归店', async () => {
    const prisma = makeAggPrisma();
    prisma.order.findMany.mockResolvedValue([
      { storeId: null, userId: 'u1', totalAmountFen: 1000 },
      { storeId: null, userId: null, totalAmountFen: 1000 }, // 兑换/客服代下无 userId
    ]);
    prisma.channelBinding.findMany.mockResolvedValue([
      { userId: 'u1', storeId: 's1' },
      { userId: 'u1', storeId: 's2' }, // partial unique 不允许；脏数据下 Map 语义取末条，仍只归一店
    ]);
    const r = await computeAttributedStoreRevenue(prisma as any, SINCE, UNTIL);
    expect(r.total.orders).toBe(2);
    expect(r.byStore.get('s2')?.orders).toBe(1);
    expect(r.byStore.get('s1')).toBeUndefined();
    expect(r.unattributed).toEqual({ revenueFen: 1000, orders: 1 });
  });

  it('绑定查询只对需要归因的下单人批量发起（无直归待归因用户时不查询）', async () => {
    const prisma = makeAggPrisma();
    prisma.order.findMany.mockResolvedValue([{ storeId: 's1', userId: 'u1', totalAmountFen: 100 }]);
    const r = await computeAttributedStoreRevenue(prisma as any, SINCE, UNTIL);
    expect(r.byStore.get('s1')).toEqual({ revenueFen: 100, orders: 1 });
    expect(prisma.channelBinding.findMany).not.toHaveBeenCalled();
  });
});
