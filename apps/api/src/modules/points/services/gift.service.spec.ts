import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { GiftService } from './gift.service';
import { PointsService } from './points.service';

/** 构造带 mock 依赖的 GiftService（$transaction 直通回调） */
function createService() {
  const tx: any = {
    gift: { updateMany: vi.fn() },
    order: { create: vi.fn() },
  };
  const prisma: any = {
    gift: { findFirst: vi.fn(), updateMany: vi.fn() },
    address: { findFirst: vi.fn() },
    user: { findUnique: vi.fn() },
    order: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    pointsLedger: { findFirst: vi.fn(), findUnique: vi.fn() },
    $transaction: vi.fn(async (fn: any) => fn(tx)),
  };
  const orderNoService: any = { generate: vi.fn(async () => 'WS260101000001') };
  const pointsService: any = { spend: vi.fn(), earn: vi.fn() };
  const service = new GiftService(
    prisma,
    orderNoService,
    pointsService as unknown as PointsService,
  );
  return { service, prisma, tx, pointsService, orderNoService };
}

/** 预置「礼品/地址/用户」三项前置查询通过 */
function stubPrechecks(prisma: any, giftOverrides: Record<string, any> = {}) {
  prisma.gift.findFirst.mockResolvedValue({
    id: 'g1',
    name: '试用装',
    pointsPrice: 100,
    cashPriceFen: 0,
    coverImage: 'cover.png',
    stock: 5,
    ...giftOverrides,
  });
  prisma.address.findFirst.mockResolvedValue({ id: 'a1', userId: 'u1', receiver: '张三' });
  prisma.user.findUnique.mockResolvedValue({ id: 'u1', pointsBalance: 1000 });
}

const ORDER_INCLUDE = { gift: { select: { id: true, name: true, coverImage: true } } };

describe('GiftService.redeem', () => {
  it('纯积分兑换（cashPriceFen=0）：维持直接 PAID、0 元、无 expireAt', async () => {
    const { service, prisma, tx, pointsService } = createService();
    stubPrechecks(prisma);
    tx.gift.updateMany.mockResolvedValue({ count: 1 });
    tx.order.create.mockResolvedValue({ id: 'o1', orderNo: 'WS1', status: 'PAID' });

    const order = await service.redeem('u1', { giftId: 'g1', addressId: 'a1' });

    expect(order).toEqual({ id: 'o1', orderNo: 'WS1', status: 'PAID' });
    expect(tx.gift.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'g1', stock: { gte: 1 } } }),
    );
    expect(tx.order.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'POINTS_REDEEM',
        userId: 'u1',
        giftId: 'g1',
        unitPriceFen: 0,
        totalAmountFen: 0,
        pointsCost: 100,
        status: 'PAID',
        paidAt: expect.any(Date),
        expireAt: undefined,
      }),
      include: ORDER_INCLUDE,
    });
    expect(pointsService.spend).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        userId: 'u1',
        amount: 100,
        idempotencyKey: 'ORDER_REDEEM:o1',
        refOrderId: 'o1',
      }),
    );
  });

  it('积分+现金（cashPriceFen>0）：建 PENDING 单、金额=现金价格、带 expireAt、无 paidAt', async () => {
    const { service, prisma, tx, pointsService } = createService();
    stubPrechecks(prisma, { cashPriceFen: 990 });
    tx.gift.updateMany.mockResolvedValue({ count: 1 });
    tx.order.create.mockImplementation(async ({ data }: any) => ({ id: 'o2', ...data }));

    await service.redeem('u1', { giftId: 'g1', addressId: 'a1' });

    expect(tx.order.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'POINTS_REDEEM',
        unitPriceFen: 990,
        totalAmountFen: 990,
        pointsCost: 100,
        status: 'PENDING',
        paidAt: undefined,
        expireAt: expect.any(Date),
      }),
      include: ORDER_INCLUDE,
    });
    expect(pointsService.spend).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ idempotencyKey: 'ORDER_REDEEM:o2', amount: 100 }),
    );
  });

  it('库存不足：抛 400 且不建单不扣积分（事务回滚）', async () => {
    const { service, prisma, tx, pointsService } = createService();
    stubPrechecks(prisma);
    tx.gift.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.redeem('u1', { giftId: 'g1', addressId: 'a1' })).rejects.toThrow(
      BadRequestException,
    );
    expect(tx.order.create).not.toHaveBeenCalled();
    expect(pointsService.spend).not.toHaveBeenCalled();
  });

  it('积分余额不足：前置校验 400，未进入事务', async () => {
    const { service, prisma } = createService();
    stubPrechecks(prisma);
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', pointsBalance: 50 });

    await expect(service.redeem('u1', { giftId: 'g1', addressId: 'a1' })).rejects.toThrow(
      '积分余额不足',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('GiftService.cancelRedeemOrder 守卫', () => {
  it('PENDING 换购单拒绝取消（由关单 Cron 处理）', async () => {
    const { service, prisma } = createService();
    prisma.order.findUnique.mockResolvedValue({
      id: 'o2',
      source: 'POINTS_REDEEM',
      status: 'PENDING',
      totalAmountFen: 990,
    });

    await expect(service.cancelRedeemOrder('o2', '测试')).rejects.toThrow('无法取消');
  });

  it('PAID 换购单（totalAmountFen>0）拒绝取消退积分，须走微信退款', async () => {
    const { service, prisma } = createService();
    prisma.order.findUnique.mockResolvedValue({
      id: 'o3',
      source: 'POINTS_REDEEM',
      status: 'PAID',
      totalAmountFen: 990,
    });

    await expect(service.cancelRedeemOrder('o3', '测试')).rejects.toThrow('微信原路退回');
  });

  it('PAID 纯积分兑换单可取消（状态 CAS 放行）', async () => {
    const { service, prisma } = createService();
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1',
      source: 'POINTS_REDEEM',
      status: 'PAID',
      totalAmountFen: 0,
      giftId: 'g1',
      quantity: 1,
      metadata: {},
      userId: 'u1',
    });
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    prisma.gift.updateMany.mockResolvedValue({ count: 1 });
    prisma.pointsLedger.findFirst.mockResolvedValue({ userId: 'u1', delta: -100 });
    prisma.pointsLedger.findUnique.mockResolvedValue(null);
    prisma.$transaction.mockImplementation(async (fn: any) => fn(prisma));

    const result = await service.cancelRedeemOrder('o1', '不想要了');

    expect(result).toMatchObject({ id: 'o1', status: 'CANCELLED' });
    expect(prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', status: { in: ['PAID', 'SHIPPED'] } },
        data: expect.objectContaining({ status: 'CANCELLED' }),
      }),
    );
  });

  it('COMPLETED（已核销/已确认收货）拒绝取消退积分', async () => {
    const { service, prisma } = createService();
    prisma.order.findUnique.mockResolvedValue({
      id: 'o4',
      source: 'POINTS_REDEEM',
      status: 'COMPLETED',
      totalAmountFen: 0,
    });

    await expect(service.cancelRedeemOrder('o4', '测试')).rejects.toThrow('无法取消');
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('状态 CAS 失守（并发核销已推进）→ 抛错回滚，不退积分', async () => {
    const { service, prisma, pointsService } = createService();
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1',
      source: 'POINTS_REDEEM',
      status: 'PAID',
      totalAmountFen: 0,
      giftId: 'g1',
      quantity: 1,
      metadata: {},
      userId: 'u1',
    });
    // 读时 PAID，写时已被并发核销推进 → CAS count=0
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.pointsLedger.findFirst.mockResolvedValue({ userId: 'u1', delta: -100 });
    prisma.$transaction.mockImplementation(async (fn: any) => fn(prisma));

    await expect(service.cancelRedeemOrder('o1', '测试')).rejects.toThrow('订单状态已变化');
    expect(pointsService.earn).not.toHaveBeenCalled();
    expect(prisma.gift.updateMany).not.toHaveBeenCalled();
  });
});

// ─── D5-B 员工钱包（walletType=STAFF）：兑换 / 取消回补 ──────────────────────

/** STAFF 侧独立桩：gift 预置 + staff_points_account 条件扣减 + ledger 记账 */
function createStaffHarness(opts: { balances?: Record<string, number> } = {}) {
  const base = createService();
  const { tx, prisma } = base;
  prisma.gift.findFirst.mockResolvedValue({
    id: 'g1',
    name: '员工礼品',
    pointsPrice: 100,
    cashPriceFen: 0,
    coverImage: 'cover.png',
    stock: 5,
  });
  // 条件扣减桩：balance >= amount 才成功（模拟 CAS），并联动 findUnique 回读新余额
  const balances: Record<string, number> = { acc_expert: 200, ...(opts.balances ?? {}) };
  tx.order.updateMany = vi.fn(); // base tx.order 只有 create（顾客单取消 CAS 在此测试走 tx）
  tx.gift.updateMany.mockResolvedValue({ count: 1 }); // 库存条件扣减默认成功
  tx.staffPointsAccount = {
    updateMany: vi.fn(async ({ where, data }: any) => {
      const cur = balances[where.id] ?? 0;
      if (cur < where.balance.gte) return { count: 0 };
      balances[where.id] = cur - data.balance.decrement;
      return { count: 1 };
    }),
    findUnique: vi.fn(async ({ where }: any) => ({ id: where.id, balance: balances[where.id] })),
    update: vi.fn(async ({ where, data }: any) => {
      balances[where.id] = (balances[where.id] ?? 0) + data.balance.increment;
      return { id: where.id, balance: balances[where.id] };
    }),
  };
  tx.staffPointsLedger = {
    findFirst: vi.fn(async () => null),
    findUnique: vi.fn(async () => null),
    create: vi.fn(async ({ data }: any) => ({ id: 'led_1', ...data })),
  };
  prisma.staffPointsLedger = tx.staffPointsLedger;
  return { ...base, balances };
}

const STAFF_PARAMS = {
  staffExtId: 12,
  candidates: [
    { id: 'acc_expert', identityType: 'expert' },
    { id: 'acc_guide', identityType: 'guide' },
  ],
  giftId: 'g1',
  address: {
    receiver: '张小丽',
    phone: '13800001234',
    province: '广东省',
    city: '深圳市',
    district: '南山区',
    detail: '科技园 1 栋',
  },
};

describe('GiftService.redeemForStaff（D5-B 员工钱包）', () => {
  it('纯积分兑换：建 STAFF 单（挂 staffExtId、0 元、PAID）+ REDEEM 流水（负数额、credentialId=单号、balanceAfter 连续）', async () => {
    const { service, tx, orderNoService, balances, pointsService } = createStaffHarness();
    tx.order.create.mockImplementation(async ({ data }: any) => ({ id: 'o_staff', ...data }));

    const order = await service.redeemForStaff(STAFF_PARAMS);

    expect(order).toMatchObject({ id: 'o_staff', status: 'PAID', walletType: 'STAFF' });
    expect(tx.order.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'POINTS_REDEEM',
        walletType: 'STAFF',
        staffExtId: 12,
        // userId 键整体不出现（员工单不挂顾客）——见下方键位断言
        totalAmountFen: 0,
        pointsCost: 100,
        status: 'PAID',
        paidAt: expect.any(Date),
        addressSnapshot: STAFF_PARAMS.address,
      }),
      include: ORDER_INCLUDE,
    });
    const createdData = tx.order.create.mock.calls[0][0].data as Record<string, unknown>;
    expect('userId' in createdData).toBe(false);
    expect('expireAt' in createdData).toBe(false);
    // 顾客扣分通道不得经过
    expect(pointsService.spend).not.toHaveBeenCalled();
    // 扣减落 expert 候选（首个余额足够者）
    expect(balances.acc_expert).toBe(100);
    // REDEEM 流水：负数额 + balanceAfter 快照 + credentialId=兑换单号 + sourceId=订单 id
    expect(tx.staffPointsLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accountId: 'acc_expert',
        type: 'REDEEM',
        amount: -100,
        balanceAfter: 100,
        credentialId: 'WS260101000001',
        sourceId: 'o_staff',
      }),
    });
  });

  it('积分+现金礼品拒绝：员工钱包无支付环节', async () => {
    const { service, tx } = createStaffHarness();
    service['prisma'].gift.findFirst.mockResolvedValue({
      id: 'g1',
      name: '换购品',
      pointsPrice: 100,
      cashPriceFen: 990,
      stock: 5,
    });
    await expect(service.redeemForStaff(STAFF_PARAMS)).rejects.toThrow('员工积分钱包暂不支持');
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('余额不足：候选逐个条件扣减全失败 → 400，不建单（事务回滚）', async () => {
    const { service, tx, balances } = createStaffHarness({ balances: { acc_expert: 50 } });
    await expect(service.redeemForStaff(STAFF_PARAMS)).rejects.toThrow('积分余额不足');
    expect(tx.order.create).not.toHaveBeenCalled();
    expect(balances.acc_expert).toBe(50);
  });

  it('库存不足：条件扣减 count=0 → 400，不动钱包余额', async () => {
    const { service, tx, balances } = createStaffHarness();
    tx.gift.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.redeemForStaff(STAFF_PARAMS)).rejects.toThrow('礼品库存不足');
    expect(balances.acc_expert).toBe(200);
    expect(tx.staffPointsLedger.create).not.toHaveBeenCalled();
  });

  it('礼品下架：404', async () => {
    const { service, prisma } = createStaffHarness();
    prisma.gift.findFirst.mockResolvedValue(null);
    await expect(service.redeemForStaff(STAFF_PARAMS)).rejects.toThrow('礼品不存在或已下架');
  });
});

describe('GiftService.cancelRedeemOrder（D5-B 钱包分流回补）', () => {
  function stubStaffOrder(over: Record<string, any> = {}) {
    return {
      id: 'o_staff',
      orderNo: 'WS1',
      source: 'POINTS_REDEEM',
      status: 'PAID',
      totalAmountFen: 0,
      walletType: 'STAFF',
      giftId: 'g1',
      quantity: 1,
      metadata: {},
      ...over,
    };
  }

  it('STAFF 单取消：回补员工钱包（EARN 正数额、balanceAfter 连续、幂等键唯一）', async () => {
    const { service, tx, prisma, balances } = createStaffHarness();
    prisma.order.findUnique.mockResolvedValue(stubStaffOrder());
    tx.order.updateMany.mockResolvedValue({ count: 1 });
    tx.staffPointsLedger.findFirst.mockResolvedValue({
      id: 'led_spend',
      accountId: 'acc_expert',
      type: 'REDEEM',
      amount: -100,
      sourceId: 'o_staff',
    });
    tx.staffPointsLedger.findUnique.mockResolvedValue(null);

    await service.cancelRedeemOrder('o_staff', '不想要了');

    expect(balances.acc_expert).toBe(300); // 200 + 100 回补
    expect(tx.staffPointsLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accountId: 'acc_expert',
        type: 'EARN',
        amount: 100,
        balanceAfter: 300,
        credentialId: 'ORDER_REDEEM_REFUND:o_staff',
        sourceId: 'o_staff',
      }),
    });
    // 顾客积分通道不得经过
    expect(prisma.pointsLedger.findFirst).not.toHaveBeenCalled();
  });

  it('已取消单再取消：状态守卫 400，不动钱包余额', async () => {
    const { service, tx, prisma, balances } = createStaffHarness();
    prisma.order.findUnique.mockResolvedValue(stubStaffOrder({ status: 'CANCELLED' }));

    await expect(service.cancelRedeemOrder('o_staff', '重复取消')).rejects.toThrow('无法取消');
    expect(balances.acc_expert).toBe(200);
    expect(tx.staffPointsLedger.create).not.toHaveBeenCalled();
  });

  it('refundKey 已见（此前已回补过）：CAS 成功但不重复回补（幂等）', async () => {
    const env2 = createStaffHarness();
    env2.prisma.order.findUnique.mockResolvedValue(stubStaffOrder());
    env2.tx.order.updateMany.mockResolvedValue({ count: 1 });
    env2.tx.staffPointsLedger.findFirst.mockResolvedValue({
      id: 'led_spend',
      accountId: 'acc_expert',
      type: 'REDEEM',
      amount: -100,
      sourceId: 'o_staff',
    });
    env2.tx.staffPointsLedger.findUnique.mockResolvedValue({ id: 'led_refund' });
    await env2.service.cancelRedeemOrder('o_staff', '再次取消');
    expect(env2.balances.acc_expert).toBe(200);
    expect(env2.tx.staffPointsLedger.create).not.toHaveBeenCalled();
  });
});
