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

  it('积分+邮费换购（cashPriceFen>0）：建 PENDING 单、金额=邮费、带 expireAt、无 paidAt', async () => {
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
