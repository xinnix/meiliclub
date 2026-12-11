import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@meiliclub/database';
import { MembershipService, addOneYear, GROWTH_RATE_KEY } from './membership.service';

/**
 * 成长值服务测试：换算比例、入账幂等、实时升级（只升不降）、
 * 退款按原流水比例回扣、等级匹配、周期锚点闰日。
 */

function makeLevels() {
  return [
    { id: 'lv1', name: '普通会员', icon: null, benefits: [], minGrowthValue: 0, isActive: true },
    { id: 'lv2', name: '润活会员', icon: null, benefits: [], minGrowthValue: 500, isActive: true },
    { id: 'lv3', name: '钻致会员', icon: null, benefits: [], minGrowthValue: 2000, isActive: true },
    {
      id: 'lv4',
      name: '挚爱黑卡',
      icon: null,
      benefits: [],
      minGrowthValue: 6000,
      isActive: false, // 停用：不参与匹配
    },
  ];
}

function makeTx() {
  return {
    growthValueLedger: {
      create: vi.fn(async ({ data }: any) => data),
      findUnique: vi.fn(async () => null),
      aggregate: vi.fn(async () => ({ _sum: { delta: null } })),
    },
    user: {
      findUnique: vi.fn(async () => null),
      update: vi.fn(async ({ data }: any) => {
        const inc = data.cycleGrowthValue?.increment ?? 0;
        return { cycleGrowthValue: 1000 + inc, levelId: null, level: null };
      }),
    },
  };
}

function createService(config: Record<string, string> = {}) {
  const prisma: any = {
    // 模拟 Prisma where isActive + orderBy minGrowthValue desc
    membershipLevel: {
      findMany: vi.fn(async (args: any) =>
        makeLevels()
          .filter((l) => !args?.where?.isActive || l.isActive)
          .sort((a, b) => b.minGrowthValue - a.minGrowthValue),
      ),
    },
    user: { findUnique: vi.fn(), findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (fn: any) => fn(makeTx())),
  };
  const redis: any = {
    acquireLock: vi.fn(async () => 'lock_val'),
    releaseLock: vi.fn(async () => undefined),
  };
  const settings: any = { get: vi.fn((k: string) => config[k]) };
  const service = new MembershipService(prisma, settings, redis);
  return { service, prisma, settings, redis };
}

describe('换算比例', () => {
  it('未配置 → 默认 1 元 = 1 成长值', () => {
    const { service } = createService();
    expect(service.getGrowthRate()).toBe(1);
  });

  it(`配置 ${GROWTH_RATE_KEY} → 生效；非法值回退默认`, () => {
    const { service } = createService({ [GROWTH_RATE_KEY]: '2.5' });
    expect(service.getGrowthRate()).toBe(2.5);
    const { service: bad } = createService({ [GROWTH_RATE_KEY]: 'abc' });
    expect(bad.getGrowthRate()).toBe(1);
    const { service: neg } = createService({ [GROWTH_RATE_KEY]: '-1' });
    expect(neg.getGrowthRate()).toBe(1);
  });
});

describe('applyGrowth · 支付入账', () => {
  it('100 元订单 rate=1 → delta 100，冗余字段 increment', async () => {
    const { service } = createService();
    const tx = makeTx();
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_PAID',
      sourceId: 'ord1',
      fen: 10000,
    });
    expect(tx.growthValueLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u1', delta: 100, rate: 1, source: 'ORDER_PAID' }),
    });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1' },
        data: {
          cycleGrowthValue: { increment: 100 },
          lifetimeGrowthValue: { increment: 100 },
        },
      }),
    );
  });

  it('rate=2.5 → 100 元 = 250 成长值', async () => {
    const { service } = createService({ [GROWTH_RATE_KEY]: '2.5' });
    const tx = makeTx();
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_PAID',
      sourceId: 'ord1',
      fen: 10000,
    });
    expect(tx.growthValueLedger.create.mock.calls[0][0].data.delta).toBe(250);
  });

  it('0 元 → delta 0 不写流水不更新用户', async () => {
    const { service } = createService();
    const tx = makeTx();
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_PAID',
      sourceId: 'ord1',
      fen: 0,
    });
    expect(tx.growthValueLedger.create).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('幂等键冲突（P2002）静默返回，不更新用户', async () => {
    const { service } = createService();
    const tx = makeTx();
    tx.growthValueLedger.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.applyGrowth(tx as any, {
        userId: 'u1',
        source: 'ORDER_PAID',
        sourceId: 'ord1',
        fen: 10000,
      }),
    ).resolves.toBeUndefined();
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});

describe('applyGrowth · 实时升级（只升不降）', () => {
  it('本期 1000 → 1100 已是润活（500 门槛）未达钻致（2000）：入账但不升等级', async () => {
    const { service, prisma } = createService();
    const tx = makeTx();
    tx.user.update.mockResolvedValue({
      cycleGrowthValue: 1100,
      levelId: 'lv2',
      level: { minGrowthValue: 500 },
    });
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_PAID',
      sourceId: 'ord1',
      fen: 10000,
    });
    // 只有一次冗余字段 update，没有第二次 levelId update
    expect(tx.user.update).toHaveBeenCalledTimes(1);
    expect(prisma.membershipLevel.findMany).toHaveBeenCalled();
  });

  it('跨过门槛 2000 → 2100：levelId 更新为钻致会员', async () => {
    const { service } = createService();
    const tx = makeTx();
    tx.user.update.mockResolvedValue({
      cycleGrowthValue: 2100,
      levelId: 'lv2',
      level: { minGrowthValue: 500 },
    });
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_PAID',
      sourceId: 'ord1',
      fen: 10000,
    });
    expect(tx.user.update).toHaveBeenCalledTimes(2);
    expect(tx.user.update.mock.calls[1][0]).toEqual(
      expect.objectContaining({ where: { id: 'u1' }, data: { levelId: 'lv3' } }),
    );
  });

  it('无等级（普通会员）用户首笔达标 → 升级', async () => {
    const { service } = createService();
    const tx = makeTx();
    tx.user.update.mockResolvedValue({
      cycleGrowthValue: 600,
      levelId: null,
      level: null,
    });
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_PAID',
      sourceId: 'ord1',
      fen: 60000,
    });
    expect(tx.user.update.mock.calls[1][0].data.levelId).toBe('lv2');
  });
});

describe('applyGrowth · 退款回扣', () => {
  it('按原支付流水 delta 比例回扣：原 100 退一半 → -50', async () => {
    const { service } = createService({ [GROWTH_RATE_KEY]: '9' }); // 比例已改：退款不受新比例影响
    const tx = makeTx();
    tx.growthValueLedger.findUnique.mockResolvedValue({ delta: 100 });
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_REFUND',
      sourceId: 'ord1',
      fen: 5000,
      originTotalFen: 10000,
    });
    expect(tx.growthValueLedger.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ delta: -50, rate: 9, source: 'ORDER_REFUND' }),
    );
  });

  it('原流水缺失 → 回退按当前比例折算负值', async () => {
    const { service } = createService();
    const tx = makeTx();
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_REFUND',
      sourceId: 'ord1',
      fen: 5000,
      originTotalFen: 10000,
    });
    expect(tx.growthValueLedger.create.mock.calls[0][0].data.delta).toBe(-50);
  });

  it('退款不触发等级匹配（不实时降级）', async () => {
    const { service, prisma } = createService();
    const tx = makeTx();
    tx.growthValueLedger.findUnique.mockResolvedValue({ delta: 100 });
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_REFUND',
      sourceId: 'ord1',
      fen: 10000,
      originTotalFen: 10000,
    });
    expect(prisma.membershipLevel.findMany).not.toHaveBeenCalled();
    expect(tx.user.update).toHaveBeenCalledTimes(1); // 只有冗余字段扣减
  });

  it('0 元退款（原流水 delta 0 场景）→ 不写流水', async () => {
    const { service } = createService();
    const tx = makeTx();
    tx.growthValueLedger.findUnique.mockResolvedValue({ delta: 0 });
    await service.applyGrowth(tx as any, {
      userId: 'u1',
      source: 'ORDER_REFUND',
      sourceId: 'ord1',
      fen: 5000,
      originTotalFen: 10000,
    });
    expect(tx.growthValueLedger.create).not.toHaveBeenCalled();
  });
});

describe('resolveByGrowth · 等级匹配', () => {
  it('命中：1200 → 润活会员，下一级钻致 2000', async () => {
    const { service } = createService();
    const { level, nextLevel } = await service.resolveByGrowth(1200);
    expect(level?.id).toBe('lv2');
    expect(nextLevel).toEqual({ name: '钻致会员', minGrowthValue: 2000 });
  });

  it('0 成长值 → 普通会员（0 门槛）', async () => {
    const { service } = createService();
    const { level } = await service.resolveByGrowth(0);
    expect(level?.id).toBe('lv1');
  });

  it('7000 → 最高启用等级钻致（黑卡停用不参与），无下一级', async () => {
    const { service } = createService();
    const { level, nextLevel } = await service.resolveByGrowth(7000);
    expect(level?.id).toBe('lv3');
    expect(nextLevel).toBeNull();
  });
});

describe('getMembershipForUser · 存储等级为空的读时兜底', () => {
  function summaryCase(user: any) {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(user);
    return { service, prisma };
  }

  const baseUser = {
    cycleGrowthValue: 0,
    lifetimeGrowthValue: 0,
    currentCycleEndAt: new Date('2027-12-04T00:00:00Z'),
    level: null,
  };

  it('无存储等级 + 成长值 0 → 兜底命中 0 门槛启用等级（银卡类），nextLevel 为最低未达标档', async () => {
    const { service } = summaryCase({ ...baseUser });
    const res = await service.getMembershipForUser('u1');
    expect(res?.level?.id).toBe('lv1');
    expect(res?.nextLevel).toEqual({ name: '润活会员', minGrowthValue: 500 });
    expect(res?.nextGapGrowth).toBe(500);
  });

  it('无存储等级 + 无任何启用等级 → level null 不抛错', async () => {
    const { service, prisma } = summaryCase({ ...baseUser });
    prisma.membershipLevel.findMany.mockResolvedValue([]);
    const res = await service.getMembershipForUser('u1');
    expect(res?.level).toBeNull();
    expect(res?.nextLevel).toBeNull();
    expect(res?.nextGapGrowth).toBeNull();
  });

  it('有存储等级 → 原样返回存储快照，与既有口径完全一致', async () => {
    const { service } = summaryCase({
      ...baseUser,
      lifetimeGrowthValue: 3000,
      level: {
        id: 'lv3',
        name: '钻致会员',
        icon: 'i.png',
        benefits: ['a', 'b'],
        minGrowthValue: 2000,
      },
    });
    const res = await service.getMembershipForUser('u1');
    expect(res?.level).toEqual({
      id: 'lv3',
      name: '钻致会员',
      icon: 'i.png',
      benefits: ['a', 'b'],
      minGrowthValue: 2000,
    });
    expect(res?.nextLevel).toEqual({ name: '润活会员', minGrowthValue: 500 });
    expect(res?.cycleGrowthValue).toBe(0);
    expect(res?.lifetimeGrowthValue).toBe(3000);
    expect(res?.cycleEndAt).toEqual(new Date('2027-12-04T00:00:00Z'));
  });
});

describe('addOneYear · 周期锚点', () => {
  it('普通日期 +1 年', () => {
    expect(addOneYear(new Date('2026-12-04T00:00:00Z')).toISOString()).toBe(
      '2027-12-04T00:00:00.000Z',
    );
  });

  it('闰日 2/29 → 次年 2/28（不进位 3/1）', () => {
    expect(addOneYear(new Date('2028-02-29T00:00:00Z')).toISOString()).toBe(
      '2029-02-28T00:00:00.000Z',
    );
  });
});

describe('settleUser · 周期结算（保级/降级/归零/推进）', () => {
  function settleCase(cycleGrowthValue: number) {
    const { service } = createService();
    const tx = makeTx();
    tx.user.findUnique.mockResolvedValue({
      cycleGrowthValue,
      currentCycleEndAt: new Date('2027-12-04T00:00:00Z'),
    });
    return { service, tx };
  }

  it('本期 2100 达钻致门槛 → 保级钻致，成长值归零，周期推进 1 年', async () => {
    const { service, tx } = settleCase(2100);
    await service.settleUser(tx as any, 'u1');
    const update = tx.user.update.mock.calls[0][0];
    expect(update.data).toEqual({
      levelId: 'lv3',
      cycleGrowthValue: 0,
      currentCycleEndAt: new Date('2028-12-04T00:00:00Z'),
    });
  });

  it('本期 300 未达标杆 → 降回普通会员（唯一降级途径）', async () => {
    const { service, tx } = settleCase(300);
    await service.settleUser(tx as any, 'u1');
    expect(tx.user.update.mock.calls[0][0].data.levelId).toBe('lv1');
    expect(tx.user.update.mock.calls[0][0].data.cycleGrowthValue).toBe(0);
  });

  it('本期 0 → 命中 0 门槛等级行（芙蓉新肌）', async () => {
    const { service, tx } = settleCase(0);
    await service.settleUser(tx as any, 'u1');
    expect(tx.user.update.mock.calls[0][0].data.levelId).toBe('lv1');
  });

  it('运营未建 0 门槛行时 → levelId null（普通会员 fallback）', async () => {
    const { service, prisma } = createService();
    prisma.membershipLevel.findMany.mockResolvedValue(
      makeLevels()
        .filter((l) => l.minGrowthValue > 0 && l.isActive)
        .sort((a, b) => b.minGrowthValue - a.minGrowthValue),
    );
    const tx = makeTx();
    tx.user.findUnique.mockResolvedValue({ cycleGrowthValue: 0, currentCycleEndAt: new Date() });
    await service.settleUser(tx as any, 'u1');
    expect(tx.user.update.mock.calls[0][0].data.levelId).toBeNull();
  });

  it('落后期间的流水归属新周期（carry 补账，不丢成长值）', async () => {
    const { service, tx } = settleCase(2100);
    tx.growthValueLedger.aggregate.mockResolvedValue({ _sum: { delta: 50 } });
    await service.settleUser(tx as any, 'u1');
    const update = tx.user.update.mock.calls[0][0];
    expect(update.data.cycleGrowthValue).toBe(50);
    expect(update.data.levelId).toBe('lv3'); // 保级判定仍按旧周期值 2100
  });

  it('用户不存在 → 静默返回', async () => {
    const { service, tx } = settleCase(0);
    tx.user.findUnique.mockResolvedValue(null);
    await expect(service.settleUser(tx as any, 'ghost')).resolves.toBeUndefined();
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});

describe('settleDueUsers · 批量结算', () => {
  it('锁被占用 → 跳过（多实例防重）', async () => {
    const { service, redis } = createService();
    redis.acquireLock.mockResolvedValue(null);
    const res = await service.settleDueUsers();
    expect(res).toEqual({ settled: 0, failed: 0 });
    expect(redis.releaseLock).not.toHaveBeenCalled();
  });

  it('扫描到期用户逐个结算，事务内 settleUser', async () => {
    const { service, prisma } = createService();
    prisma.user.findMany
      .mockResolvedValueOnce([{ id: 'u1' }, { id: 'u2' }])
      .mockResolvedValueOnce([]); // 结算推进后不再命中 → 空批终止
    const tx = makeTx();
    tx.user.findUnique.mockResolvedValue({ cycleGrowthValue: 600, currentCycleEndAt: new Date() });
    prisma.$transaction.mockImplementation(async (fn: any) => fn(tx));
    const res = await service.settleDueUsers();
    expect(res).toEqual({ settled: 2, failed: 0 });
    expect(tx.user.update).toHaveBeenCalledTimes(2);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(2);
  });

  it('单用户失败不阻塞批次，计入 failed；整批零进展时终止', async () => {
    const { service, prisma } = createService();
    prisma.user.findMany.mockResolvedValue([{ id: 'bad' }, { id: 'bad2' }]); // 两轮都失败 → 第二轮零进展终止
    prisma.$transaction.mockRejectedValue(new Error('db down'));
    const res = await service.settleDueUsers();
    expect(res.failed).toBe(2);
    expect(res.settled).toBe(0);
  });

  it('释放锁（finally，即使中途抛错）', async () => {
    const { service, prisma, redis } = createService();
    prisma.user.findMany.mockRejectedValue(new Error('boom'));
    await expect(service.settleDueUsers()).rejects.toThrow('boom');
    expect(redis.releaseLock).toHaveBeenCalled();
  });
});
