import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import { createKfCustomerTools, KfToolExecContext } from './kf-customer.tools';

/**
 * KF 顾客工具行为测试：身份硬绑定（LLM 传入的身份参数被 zod 剥离）、
 * 访客兜底（userId=null）、onlyShipped 过滤、金额元分双给、limit 收敛、物流字段透出。
 */

const IDENTITY: KfToolExecContext = {
  adminId: 'kf:wo_customer',
  externalUserId: 'wo_customer',
  contactId: 'contact_1',
  userId: 'user_1',
  openKfId: 'kf_demo',
  sessionId: 'session_1',
};

const VISITOR_CTX: KfToolExecContext = {
  adminId: 'kf:wo_visitor',
  externalUserId: 'wo_visitor',
  contactId: 'contact_2',
  userId: null,
  openKfId: 'kf_demo',
  sessionId: 'session_2',
};

function makePrisma() {
  return {
    order: { findMany: vi.fn().mockResolvedValue([]) },
  };
}

function makeRegistry(prisma = makePrisma(), pointsSummary: any = null) {
  const registry = new ToolRegistryService();
  const pointsService = { getSummaryForUser: vi.fn().mockResolvedValue(pointsSummary) } as any;
  registry.register(createKfCustomerTools(prisma as any, pointsService));
  return { registry, prisma, pointsService };
}

const SAMPLE_ORDER = {
  orderNo: 'NO20261009001',
  status: 'SHIPPED',
  quantity: 1,
  totalAmountFen: 29900,
  createdAt: new Date('2026-10-01T10:00:00Z'),
  paidAt: new Date('2026-10-01T10:01:00Z'),
  shippedAt: new Date('2026-10-02T09:00:00Z'),
  shipCompany: '中通快递',
  shipNo: 'ZTO123456789',
  product: { name: '智能净水器 Pro' },
  gift: null,
  items: [],
};

describe('kf-customer.tools', () => {
  let prisma = makePrisma();
  let registry: ToolRegistryService;

  beforeEach(() => {
    prisma = makePrisma();
    ({ registry, prisma } = makeRegistry(prisma) as any);
  });

  it('query_my_orders：身份硬绑定——LLM 塞入的 userId/contactId 被 zod 剥离，where 只含 ctx 身份', async () => {
    prisma.order.findMany.mockResolvedValue([]);
    // 恶意/幻觉参数：LLM 试图查他人数据
    await registry.execute(
      'query_my_orders',
      { userId: 'victim_user', contactId: 'victim_contact', limit: 5 },
      IDENTITY,
    );
    const call = prisma.order.findMany.mock.calls[0][0];
    expect(call.where).toEqual({
      AND: [{ OR: [{ contactId: 'contact_1' }, { userId: 'user_1' }] }],
    });
  });

  it('query_my_orders：输出含物流字段 + 金额元分双给', async () => {
    prisma.order.findMany.mockResolvedValue([SAMPLE_ORDER]);
    const r = await registry.execute('query_my_orders', {}, IDENTITY);
    expect(r.ok).toBe(true);
    const out = JSON.parse(r.content);
    expect(out.items[0]).toMatchObject({
      orderNo: 'NO20261009001',
      status: 'SHIPPED',
      shipCompany: '中通快递',
      shipNo: 'ZTO123456789',
      amount: { fen: 29900, yuan: '299.00' },
    });
  });

  it('query_my_orders：onlyShipped → where 追加 status=SHIPPED；缺省不过滤状态（含 PENDING）', async () => {
    prisma.order.findMany.mockResolvedValue([]);
    await registry.execute('query_my_orders', { onlyShipped: true }, IDENTITY);
    expect(prisma.order.findMany.mock.calls[0][0].where.AND[1]).toEqual({ status: 'SHIPPED' });

    await registry.execute('query_my_orders', {}, IDENTITY);
    expect(prisma.order.findMany.mock.calls[1][0].where.AND).toHaveLength(1);
  });

  it('query_my_orders：limit 收敛 [1,20]', async () => {
    prisma.order.findMany.mockResolvedValue([]);
    await registry.execute('query_my_orders', { limit: 999 }, IDENTITY);
    expect(prisma.order.findMany.mock.calls[0][0].take).toBe(20);
    await registry.execute('query_my_orders', { limit: 0 }, IDENTITY);
    expect(prisma.order.findMany.mock.calls[1][0].take).toBe(1);
  });

  it('query_my_orders：访客（userId=null）where 只挂 contactId，正常返回', async () => {
    prisma.order.findMany.mockResolvedValue([SAMPLE_ORDER]);
    const r = await registry.execute('query_my_orders', {}, VISITOR_CTX);
    expect(r.ok).toBe(true);
    expect(prisma.order.findMany.mock.calls[0][0].where.AND[0]).toEqual({
      OR: [{ contactId: 'contact_2' }],
    });
  });

  it('query_my_points：已绑定 → 积分/累计消费/会员等级，金额双给', async () => {
    ({ registry } = makeRegistry(prisma, {
      pointsBalance: 1200,
      totalPaidFen: 158800,
      level: { name: '黄金会员' },
      nextLevel: { name: '铂金会员' },
      nextLevelGapFen: 41200,
    }) as any);
    const r = await registry.execute('query_my_points', {}, IDENTITY);
    const out = JSON.parse(r.content);
    expect(out).toMatchObject({
      bound: true,
      pointsBalance: 1200,
      totalPaid: { fen: 158800, yuan: '1588.00' },
      levelName: '黄金会员',
      nextLevelName: '铂金会员',
      nextLevelGap: { fen: 41200, yuan: '412.00' },
    });
  });

  it('query_my_points：访客（userId=null）→ bound:false + 引导话术，不调 pointsService', async () => {
    const { registry: r2, pointsService } = makeRegistry(makePrisma());
    const r = await r2.execute('query_my_points', {}, VISITOR_CTX);
    const out = JSON.parse(r.content);
    expect(out.bound).toBe(false);
    expect(out.message).toContain('小程序');
    expect(pointsService.getSummaryForUser).not.toHaveBeenCalled();
  });

  it('query_my_points：getSummaryForUser throw（悬挂引用）→ 降级 bound:false 不炸', async () => {
    const pointsService = { getSummaryForUser: vi.fn().mockRejectedValue(new Error('用户不存在')) };
    const r2 = new ToolRegistryService();
    r2.register(createKfCustomerTools(prisma as any, pointsService as any));
    const r = await r2.execute('query_my_points', {}, IDENTITY);
    expect(JSON.parse(r.content).bound).toBe(false);
  });

  it('query_my_spending：PAID_LIKE 口径聚合 + lastPaidAt', async () => {
    prisma.order.findMany.mockResolvedValue([
      { status: 'PAID', totalAmountFen: 9900, paidAt: new Date('2026-10-05T08:00:00Z') },
      { status: 'COMPLETED', totalAmountFen: 20000, paidAt: new Date('2026-10-01T08:00:00Z') },
    ]);
    const r = await registry.execute('query_my_spending', {}, IDENTITY);
    const out = JSON.parse(r.content);
    // where 只筛 PAID_LIKE 状态
    expect(prisma.order.findMany.mock.calls[0][0].where.AND[1]).toEqual({
      status: { in: ['PAID', 'SHIPPED', 'COMPLETED'] },
    });
    expect(out.totalPaid).toEqual({ fen: 29900, yuan: '299.00' });
    expect(out.paidOrderCount).toBe(2);
    expect(out.byStatus).toEqual({ PAID: 1, COMPLETED: 1 });
    expect(out.lastPaidAt).toBe('2026-10-05T08:00:00.000Z');
  });

  it('query_my_spending：无订单 → 全零汇总，不 throw', async () => {
    prisma.order.findMany.mockResolvedValue([]);
    const r = await registry.execute('query_my_spending', {}, IDENTITY);
    const out = JSON.parse(r.content);
    expect(out.totalPaid).toEqual({ fen: 0, yuan: '0.00' });
    expect(out.paidOrderCount).toBe(0);
    expect(out.lastPaidAt).toBeNull();
  });
});
