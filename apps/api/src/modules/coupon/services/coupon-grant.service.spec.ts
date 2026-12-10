import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CouponGrantService } from './coupon-grant.service';

const FUTURE = new Date(Date.now() + 7 * 24 * 3600 * 1000);
const PAST = new Date(Date.now() - 1000);

const TEMPLATE = {
  name: '新人礼券',
  kind: 'REDEEM',
  displayPriceFen: 9900,
  product: { name: '焕肤套餐', coverImage: 'images/x.png' },
};

function buildCoupon(overrides: Record<string, any> = {}) {
  return {
    id: 'cpn1',
    token: 'tok123',
    status: 'ISSUED',
    expireAt: FUTURE,
    claimedUserId: null,
    template: TEMPLATE,
    ...overrides,
  };
}

function buildPrisma() {
  const tx = {
    coupon: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    couponGrant: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  return {
    couponGrant: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn((fn: any) => fn(tx)),
    __tx: tx,
  };
}

describe('CouponGrantService 不领不入账领取语义', () => {
  it('claim owner 校验：定向券非本人领取拒绝，不进事务', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: 'u1',
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon(),
    });
    const svc = new CouponGrantService(prisma as any);
    await expect(svc.claim('u2', 'g1')).rejects.toThrow(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('claim 过期拒绝：券已过 expireAt 不可领取', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: 'u1',
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon({ expireAt: PAST }),
    });
    const svc = new CouponGrantService(prisma as any);
    await expect(svc.claim('u1', 'g1')).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('claim 幂等：已 CLAIMED 且本人重复领取直接回执（不报错、不再入账）', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: 'u1',
      touchStatus: 'CLAIMED',
      claimedAt: PAST,
      coupon: buildCoupon({ claimedUserId: 'u1' }),
    });
    const svc = new CouponGrantService(prisma as any);
    const out = await svc.claim('u1', 'g1');
    expect(out).toMatchObject({ grantId: 'g1', couponId: 'cpn1', couponToken: 'tok123' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('claim 公开券 ownerUserId=null：任意登录用户可领取入账', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: null,
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon(),
    });
    const svc = new CouponGrantService(prisma as any);
    const out = await svc.claim('u9', 'g1');
    expect(prisma.__tx.coupon.updateMany).toHaveBeenCalledWith({
      where: { id: 'cpn1', status: 'ISSUED', expireAt: { gt: expect.any(Date) } },
      data: { claimedUserId: 'u9' },
    });
    expect(prisma.__tx.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'CLAIMED', claimedAt: expect.any(Date) },
    });
    expect(out).toMatchObject({ grantId: 'g1', couponId: 'cpn1', couponToken: 'tok123' });
  });

  it('claim 深链直兑回填：券已 REDEEMED 且本人兑换 → 回填发放单 CLAIMED', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: 'u1',
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon({ status: 'REDEEMED', claimedUserId: 'u1' }),
    });
    const svc = new CouponGrantService(prisma as any);
    const out = await svc.claim('u1', 'g1');
    expect(prisma.__tx.couponGrant.update).toHaveBeenCalledWith({
      where: { id: 'g1' },
      data: { touchStatus: 'CLAIMED', claimedAt: expect.any(Date) },
    });
    expect(prisma.__tx.coupon.updateMany).not.toHaveBeenCalled();
    expect(out.couponId).toBe('cpn1');
  });

  it('claim REDEEMED 且他人已兑换 → 拒绝', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: null,
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon({ status: 'REDEEMED', claimedUserId: 'u1' }),
    });
    const svc = new CouponGrantService(prisma as any);
    await expect(svc.claim('u9', 'g1')).rejects.toThrow(BadRequestException);
  });

  it('claim 发放单不存在 → NotFound', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue(null);
    const svc = new CouponGrantService(prisma as any);
    await expect(svc.claim('u1', 'nope')).rejects.toThrow(NotFoundException);
  });

  it('pending：只查本人未领取未过期（EXPIRED 惰性不物化），创建时间倒序', async () => {
    const prisma = buildPrisma();
    const svc = new CouponGrantService(prisma as any);
    const out = await svc.pending('u1');
    expect(prisma.couponGrant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ownerUserId: 'u1',
          touchStatus: { in: ['PENDING', 'POPPED', 'NOTIFIED', 'SKIPPED'] },
          coupon: { status: 'ISSUED', expireAt: { gt: expect.any(Date) } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(out.grants).toEqual([]);
  });

  it('pending：映射模板摘要（券型/名称/商品/面值/图/有效期）', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findMany.mockResolvedValue([{ id: 'g1', coupon: buildCoupon() }]);
    const svc = new CouponGrantService(prisma as any);
    const out = await svc.pending('u1');
    expect(out.grants).toEqual([
      {
        grantId: 'g1',
        kind: 'REDEEM',
        templateName: '新人礼券',
        productName: '焕肤套餐',
        displayPriceFen: 9900,
        coverImage: 'images/x.png',
        expireAt: FUTURE.toISOString(),
      },
    ]);
  });

  it('displayed：PENDING→POPPED、displayedAt 固化、displayCount+1', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue({ id: 'g1', ownerUserId: 'u1' });
    const svc = new CouponGrantService(prisma as any);
    await svc.displayed('g1', 'u1');
    expect(prisma.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: 'PENDING' },
      data: { touchStatus: 'POPPED', displayedAt: expect.any(Date) },
    });
    expect(prisma.couponGrant.update).toHaveBeenCalledWith({
      where: { id: 'g1' },
      data: { displayCount: { increment: 1 } },
    });
  });

  it('displayed owner 校验：非本人回执拒绝', async () => {
    const prisma = buildPrisma();
    prisma.couponGrant.findUnique.mockResolvedValue({ id: 'g1', ownerUserId: 'u1' });
    const svc = new CouponGrantService(prisma as any);
    await expect(svc.displayed('g1', 'u2')).rejects.toThrow(ForbiddenException);
    expect(prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });
});
