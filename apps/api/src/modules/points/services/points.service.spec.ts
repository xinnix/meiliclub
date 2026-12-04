import { describe, expect, it, vi } from 'vitest';
import { PointsService } from './points.service';
import { MembershipService } from './membership.service';

/** 构造带 mock 依赖的 PointsService（ConfigService 固定倍率 1） */
function createService(config: Record<string, string> = {}) {
  const prisma: any = {
    user: {
      update: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    pointsLedger: { create: vi.fn(), findMany: vi.fn(async () => []), findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  const configService: any = { get: vi.fn((key: string) => config[key]) };
  const settingsService: any = { get: vi.fn(() => config['GROWTH_VALUE_PER_YUAN']) };
  const membershipService = new MembershipService(prisma, settingsService, {
    acquireLock: vi.fn(async () => 'lock_val'),
    releaseLock: vi.fn(async () => undefined),
  } as any);
  const service = new PointsService(prisma, configService, membershipService);
  return { service, prisma, configService };
}

describe('PointsService.earnForOrder', () => {
  it('按倍率发分：100 元订单（rate=1）入账 100 分到 order.userId', async () => {
    const { service, prisma } = createService();
    prisma.user.update.mockResolvedValue({ pointsBalance: 100 });
    prisma.pointsLedger.create.mockResolvedValue({ id: 'l1' });

    await service.earnForOrder(prisma as any, {
      id: 'ord1',
      userId: 'u1',
      totalAmountFen: 10000,
    });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1' },
        data: { pointsBalance: { increment: 100 } },
      }),
    );
    expect(prisma.pointsLedger.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          delta: 100,
          balanceAfter: 100,
          reasonCode: 'ORDER_PAID',
          idempotencyKey: 'ORDER_PAID:ord1',
        }),
      }),
    );
  });

  it('无关联用户（如后台手工单）则跳过发分', async () => {
    const { service, prisma } = createService();

    const result = await service.earnForOrder(prisma as any, {
      id: 'ord3',
      userId: null,
      totalAmountFen: 5000,
    });

    expect(result).toBeNull();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.pointsLedger.create).not.toHaveBeenCalled();
  });

  it('金额过小（floor 后为 0）跳过发分', async () => {
    const { service, prisma } = createService();

    const result = await service.earnForOrder(prisma as any, {
      id: 'ord4',
      userId: 'u1',
      totalAmountFen: 50,
    });

    expect(result).toBeNull();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe('PointsService.spend', () => {
  it('守卫扣减并写流水', async () => {
    const { service, prisma } = createService();
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findUnique.mockResolvedValue({ pointsBalance: 300 });
    prisma.pointsLedger.create.mockResolvedValue({ id: 'l3' });

    await service.spend(prisma as any, {
      userId: 'u1',
      amount: 200,
      reason: '兑换',
      reasonCode: 'ORDER_REDEEM',
      idempotencyKey: 'ORDER_REDEEM:ord9',
      refOrderId: 'ord9',
    });

    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1', pointsBalance: { gte: 200 } },
        data: { pointsBalance: { decrement: 200 } },
      }),
    );
    expect(prisma.pointsLedger.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          delta: -200,
          balanceAfter: 300,
          idempotencyKey: 'ORDER_REDEEM:ord9',
        }),
      }),
    );
  });

  it('余额不足抛错', async () => {
    const { service, prisma } = createService();
    prisma.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.spend(prisma as any, {
        userId: 'u1',
        amount: 200,
        reason: '兑换',
        reasonCode: 'ORDER_REDEEM',
        idempotencyKey: 'ORDER_REDEEM:ord9',
      }),
    ).rejects.toThrow('积分余额不足');
  });
});

describe('PointsService.earn 幂等', () => {
  it('流水 idempotencyKey 冲突（P2002）抛错令事务回滚', async () => {
    const { service, prisma } = createService();
    prisma.user.update.mockResolvedValue({ pointsBalance: 200 });
    prisma.pointsLedger.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.earn(prisma as any, {
        userId: 'u1',
        delta: 100,
        reason: '测试',
        reasonCode: 'ORDER_PAID',
        idempotencyKey: 'ORDER_PAID:dup',
      }),
    ).rejects.toThrow('积分重复入账');
  });
});

describe('PointsService.revokeDeduct（N6：撤销扣回允许负余额）', () => {
  it('无条件减余额并写负流水——余额可以扣成负数（不做守卫）', async () => {
    const { service, prisma } = createService();
    // 余额 50 扣 100 → -50
    prisma.user.update.mockResolvedValue({ pointsBalance: -50 });
    prisma.pointsLedger.create.mockResolvedValue({ id: 'l10' });

    await service.revokeDeduct(prisma as any, {
      userId: 'u1',
      amount: 100,
      reason: '一物一码退货回收',
      idempotencyKey: 'ITEMCODE_CLAIM_REVOKED:evt_1',
    });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1' },
        data: { pointsBalance: { decrement: 100 } },
      }),
    );
    expect(prisma.pointsLedger.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          delta: -100,
          balanceAfter: -50,
          reasonCode: 'ITEMCODE_CLAIM_REVOKED',
          idempotencyKey: 'ITEMCODE_CLAIM_REVOKED:evt_1',
        }),
      }),
    );
  });

  it('幂等键冲突（P2002）抛错令事务回滚——decrement 不能留', async () => {
    const { service, prisma } = createService();
    prisma.user.update.mockResolvedValue({ pointsBalance: -50 });
    prisma.pointsLedger.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.revokeDeduct(prisma as any, {
        userId: 'u1',
        amount: 100,
        reason: '一物一码退货回收',
        idempotencyKey: 'ITEMCODE_CLAIM_REVOKED:evt_dup',
      }),
    ).rejects.toThrow('积分重复扣回');
  });
});
