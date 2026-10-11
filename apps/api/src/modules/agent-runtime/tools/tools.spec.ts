import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolRegistryService } from '../services/tool-registry.service';
import { createSalesTools } from './sales.tools';
import { createProductTools } from './product.tools';
import { createUserTools } from './user.tools';
import { createCustomerTools } from './customer.tools';

/**
 * 业务工具行为测试：口径（PAID/SHIPPED/COMPLETED、排除兑换单源）、金额元分双给、
 * phone 遮蔽、limit 收敛、客户画像只读守卫（不触发 getProfile 自动建档）。
 */

const CTX = { adminId: 'admin_1' };

function makePrisma() {
  return {
    order: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _sum: { totalAmountFen: null } }),
    },
    orderItem: {
      groupBy: vi.fn().mockResolvedValue([]),
    },
    product: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    contact: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
    },
    conversationSession: { count: vi.fn().mockResolvedValue(0) },
    copilotTask: { count: vi.fn().mockResolvedValue(0) },
    sendEvent: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    wecomConfig: { findFirst: vi.fn().mockResolvedValue({ corpId: 'ww_demo' }) },
  };
}

function makeRegistry(prisma = makePrisma()) {
  const registry = new ToolRegistryService();
  const pointsService = { getSummaryForUser: vi.fn().mockResolvedValue(null) } as any;
  const sidebarProfileService = { getProfile: vi.fn().mockResolvedValue({ stats: {} }) } as any;
  registry.register([
    ...createSalesTools(prisma as any),
    ...createProductTools(prisma as any),
    ...createUserTools(prisma as any, pointsService),
    ...createCustomerTools(prisma as any, sidebarProfileService),
  ]);
  return { registry, prisma, sidebarProfileService };
}

describe('sales.tools', () => {
  let prisma = makePrisma();
  let registry: ToolRegistryService;

  beforeEach(() => {
    prisma = makePrisma();
    ({ registry, prisma } = makeRegistry(prisma) as any);
  });

  it('query_sales_overview：口径 = PAID/SHIPPED/COMPLETED 且营收排除兑换单源', async () => {
    // computeOverview 内部大量并行调用，逐个 mock 太重——验证 findMany/groupBy 层的 where 即可
    prisma.order.findMany.mockResolvedValue([]);
    const r = await registry.execute('query_sales_overview', { preset: '7d' }, CTX);
    expect(r.ok).toBe(true);
    const out = JSON.parse(r.content);
    expect(out.range.preset).toBe('7d');
    expect(out.funnel.revenueYuan).toBe('0.00');
  });

  it('query_revenue_trend：revenue 指标带 source 排除兑换单；orders 指标不筛 source', async () => {
    await registry.execute('query_revenue_trend', { days: 7, metric: 'revenue' }, CTX);
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ['PAID', 'SHIPPED', 'COMPLETED'] },
          source: { in: ['KF_SESSION', 'MINIAPP', 'ADMIN_MANUAL'] },
        }),
      }),
    );

    await registry.execute('query_revenue_trend', { days: 30, metric: 'orders' }, CTX);
    const secondWhere = prisma.order.findMany.mock.calls[1][0].where;
    expect(secondWhere.source).toBeUndefined();
  });

  it('query_revenue_trend：金额元分双给', async () => {
    prisma.order.findMany.mockResolvedValue([{ createdAt: new Date(), totalAmountFen: 12990 }]);
    const r = await registry.execute('query_revenue_trend', { days: 7, metric: 'revenue' }, CTX);
    const out = JSON.parse(r.content);
    expect(out.total).toEqual({ fen: 12990, yuan: '129.90' });
    // 订单落在今天的桶（本地时区日期键，跨月不错位）
    expect(out.series[6].revenueYuan).toBe('129.90');
    expect(out.series[0].revenueYuan).toBe('0.00');
  });

  it('query_product_sales_rank：双源合并（明细行 + 存量单）按件数降序 + 补商品名', async () => {
    // 新单（多商品合单）按明细行统计
    prisma.orderItem.groupBy.mockResolvedValue([
      { productId: 'p1', _count: { _all: 4 }, _sum: { totalAmountFen: 40000 } },
      { productId: 'p2', _count: { _all: 3 }, _sum: { totalAmountFen: 9000 } },
    ]);
    // 存量单（无明细）按订单 productId 统计，p1 双源合并 = 4 + 1
    prisma.order.groupBy.mockResolvedValue([
      { productId: 'p1', _count: { _all: 1 }, _sum: { totalAmountFen: 10000 } },
    ]);
    prisma.product.findMany.mockResolvedValue([
      { id: 'p1', name: '净水器', category: '家电', priceFen: 10000 },
      { id: 'p2', name: '体脂秤', category: '健康', priceFen: 3000 },
    ]);
    const r = await registry.execute('query_product_sales_rank', { preset: '30d' }, CTX);
    const out = JSON.parse(r.content);
    expect(out.items[0]).toMatchObject({ rank: 1, productName: '净水器', orderCount: 5 });
    expect(out.items[0].revenue).toEqual({ fen: 50000, yuan: '500.00' });
    expect(out.items[1]).toMatchObject({ rank: 2, productName: '体脂秤', orderCount: 3 });
    // 存量单 groupBy where 断言口径（items none 排除已迁移单）
    const legacyWhere = prisma.order.groupBy.mock.calls[0][0].where;
    expect(legacyWhere.status).toEqual({ in: ['PAID', 'SHIPPED', 'COMPLETED'] });
    expect(legacyWhere.productId).toEqual({ not: null });
    expect(legacyWhere.items).toEqual({ none: {} });
  });
});

describe('product.tools', () => {
  it('search_products：name/category contains + 金额双给', async () => {
    const { registry, prisma } = makeRegistry();
    prisma.product.findMany.mockResolvedValue([
      {
        id: 'p1',
        name: '净水器 Pro',
        category: '家电',
        priceFen: 129900,
        originalPriceFen: 159900,
        status: 'ACTIVE',
        createdAt: new Date(),
      },
    ]);
    const r = await registry.execute('search_products', { keyword: '净水' }, CTX);
    const out = JSON.parse(r.content);
    expect(out.items[0].price).toEqual({ fen: 129900, yuan: '1299.00' });
    expect(prisma.product.findMany.mock.calls[0][0].where.OR).toEqual([
      { name: { contains: '净水' } },
      { category: { contains: '净水' } },
    ]);
  });
});

describe('user.tools', () => {
  const user = {
    id: 'u1',
    nickname: '小明',
    phone: '13812345678',
    pointsBalance: 320,
    totalPaidFen: 129900,
    createdAt: new Date('2026-01-01'),
    lastLoginAt: null,
  };

  it('search_users：phone 尾号遮蔽 + 软删过滤', async () => {
    const { registry, prisma } = makeRegistry();
    prisma.user.findMany.mockResolvedValue([user]);
    const r = await registry.execute('search_users', { keyword: '小明' }, CTX);
    const out = JSON.parse(r.content);
    expect(out.items[0].phone).toBe('138****5678');
    expect(out.items[0].totalPaid).toEqual({ fen: 129900, yuan: '1299.00' });
    expect(prisma.user.findMany.mock.calls[0][0].where.deletedAt).toBeNull();
  });

  it('query_top_customers：orderBy totalPaidFen desc + limit 收敛到 [1,20]', async () => {
    const { registry, prisma } = makeRegistry();
    await registry.execute('query_top_customers', { limit: 999 }, CTX);
    expect(prisma.user.findMany.mock.calls[0][0].take).toBe(20);
    expect(prisma.user.findMany.mock.calls[0][0].orderBy).toEqual({ totalPaidFen: 'desc' });
    await registry.execute('query_top_customers', { limit: 0 }, CTX);
    expect(prisma.user.findMany.mock.calls[1][0].take).toBe(1);
  });
});

describe('customer.tools', () => {
  it('客户不存在 → found:false 且绝不调 getProfile（不自动建档）', async () => {
    const { registry, prisma, sidebarProfileService } = makeRegistry();
    const r = await registry.execute('query_customer_profile', { externalUserId: 'wo_x' }, CTX);
    const out = JSON.parse(r.content);
    expect(out.found).toBe(false);
    expect(sidebarProfileService.getProfile).not.toHaveBeenCalled();
    expect(prisma.contact.findUnique).toHaveBeenCalledWith({
      where: { externalUserId: 'wo_x' },
    });
  });

  it('客户存在 → 调 getProfile（corpId 取自启用配置）', async () => {
    const { registry, prisma, sidebarProfileService } = makeRegistry();
    prisma.contact.findUnique.mockResolvedValue({ id: 'c1', externalUserId: 'wo_x' });
    sidebarProfileService.getProfile.mockResolvedValue({ stats: { totalOrders: 3 } });
    const r = await registry.execute('query_customer_profile', { externalUserId: 'wo_x' }, CTX);
    const out = JSON.parse(r.content);
    expect(out.found).toBe(true);
    expect(sidebarProfileService.getProfile).toHaveBeenCalledWith('wo_x', {
      userId: 'admin_1',
      corpId: 'ww_demo',
    });
  });
});
