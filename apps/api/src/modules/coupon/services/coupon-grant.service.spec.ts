import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { NotFoundBusinessException } from '../../../core/exceptions';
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
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    couponTemplate: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    coupon: { count: vi.fn().mockResolvedValue(0) },
    user: { findUnique: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn((fn: any) => fn(tx)),
    __tx: tx,
  };
}

function buildDeps() {
  const prisma = buildPrisma();
  const settings = { get: vi.fn((key: string) => '') };
  const grantNotify = { notifyGrant: vi.fn().mockResolvedValue(undefined) };
  return { prisma, settings, grantNotify };
}

function buildService(deps: ReturnType<typeof buildDeps>) {
  return new CouponGrantService(deps.prisma as any, deps.settings as any, deps.grantNotify as any);
}

describe('CouponGrantService 不领不入账领取语义', () => {
  it('claim owner 校验：定向券非本人领取拒绝，不进事务', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: 'u1',
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon(),
    });
    const svc = buildService(deps);
    await expect(svc.claim('u2', 'g1')).rejects.toThrow(ForbiddenException);
    expect(deps.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('claim 过期拒绝：券已过 expireAt 不可领取', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: 'u1',
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon({ expireAt: PAST }),
    });
    const svc = buildService(deps);
    await expect(svc.claim('u1', 'g1')).rejects.toThrow(BadRequestException);
    expect(deps.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('claim 幂等：已 CLAIMED 且本人重复领取直接回执（不报错、不再入账）', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: 'u1',
      touchStatus: 'CLAIMED',
      claimedAt: PAST,
      coupon: buildCoupon({ claimedUserId: 'u1' }),
    });
    const svc = buildService(deps);
    const out = await svc.claim('u1', 'g1');
    expect(out).toMatchObject({ grantId: 'g1', couponId: 'cpn1', couponToken: 'tok123' });
    expect(deps.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('claim 公开券 ownerUserId=null：任意登录用户可领取入账', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: null,
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon(),
    });
    const svc = buildService(deps);
    const out = await svc.claim('u9', 'g1');
    expect(deps.prisma.__tx.coupon.updateMany).toHaveBeenCalledWith({
      where: { id: 'cpn1', status: 'ISSUED', expireAt: { gt: expect.any(Date) } },
      data: { claimedUserId: 'u9' },
    });
    expect(deps.prisma.__tx.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'CLAIMED', claimedAt: expect.any(Date) },
    });
    expect(out).toMatchObject({ grantId: 'g1', couponId: 'cpn1', couponToken: 'tok123' });
  });

  it('claim 深链直兑回填：券已 REDEEMED 且本人兑换 → 回填发放单 CLAIMED', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: 'u1',
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon({ status: 'REDEEMED', claimedUserId: 'u1' }),
    });
    const svc = buildService(deps);
    const out = await svc.claim('u1', 'g1');
    expect(deps.prisma.__tx.couponGrant.update).toHaveBeenCalledWith({
      where: { id: 'g1' },
      data: { touchStatus: 'CLAIMED', claimedAt: expect.any(Date) },
    });
    expect(deps.prisma.__tx.coupon.updateMany).not.toHaveBeenCalled();
    expect(out.couponId).toBe('cpn1');
  });

  it('claim REDEEMED 且他人已兑换 → 拒绝', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue({
      id: 'g1',
      ownerUserId: null,
      touchStatus: 'PENDING',
      claimedAt: null,
      coupon: buildCoupon({ status: 'REDEEMED', claimedUserId: 'u1' }),
    });
    const svc = buildService(deps);
    await expect(svc.claim('u9', 'g1')).rejects.toThrow(BadRequestException);
  });

  it('claim 发放单不存在 → NotFound', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue(null);
    const svc = buildService(deps);
    await expect(svc.claim('u1', 'nope')).rejects.toThrow(NotFoundException);
  });

  it('pending：只查本人未领取未过期（EXPIRED 惰性不物化），创建时间倒序', async () => {
    const deps = buildDeps();
    const svc = buildService(deps);
    const out = await svc.pending('u1');
    expect(deps.prisma.couponGrant.findMany).toHaveBeenCalledWith(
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

  it('pending：映射模板摘要 + 顶层 subscribeTmplId（settings 未配置为 null）', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findMany.mockResolvedValue([{ id: 'g1', coupon: buildCoupon() }]);
    const svc = buildService(deps);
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
    expect(out.subscribeTmplId).toBeNull();
  });

  it('pending：SUBSCRIBE_TMPL_COUPON 已配置 → 下发模板 id（授权埋点用）', async () => {
    const deps = buildDeps();
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    const svc = buildService(deps);
    const out = await svc.pending('u1');
    expect(out.subscribeTmplId).toBe('tmpl1');
  });

  it('displayed：PENDING→POPPED、displayedAt 固化、displayCount+1', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue({ id: 'g1', ownerUserId: 'u1' });
    const svc = buildService(deps);
    await svc.displayed('g1', 'u1');
    expect(deps.prisma.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: 'PENDING' },
      data: { touchStatus: 'POPPED', displayedAt: expect.any(Date) },
    });
    expect(deps.prisma.couponGrant.update).toHaveBeenCalledWith({
      where: { id: 'g1' },
      data: { displayCount: { increment: 1 } },
    });
  });

  it('displayed owner 校验：非本人回执拒绝', async () => {
    const deps = buildDeps();
    deps.prisma.couponGrant.findUnique.mockResolvedValue({ id: 'g1', ownerUserId: 'u1' });
    const svc = buildService(deps);
    await expect(svc.displayed('g1', 'u2')).rejects.toThrow(ForbiddenException);
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });
});

describe('CouponGrantService.grantToUsers 批量定向发券（ADMIN_BATCH，二期 item 43）', () => {
  function stubTemplate(deps: ReturnType<typeof buildDeps>, overrides: Record<string, any> = {}) {
    deps.prisma.couponTemplate.findFirst.mockResolvedValue({
      id: 'tpl1',
      name: '新人礼券',
      validDays: 30,
      totalCount: null,
      product: { coverImage: 'images/x.png' },
      ...overrides,
    });
  }

  function stubCreateTx(deps: ReturnType<typeof buildDeps>) {
    const tx = {
      coupon: { create: vi.fn().mockResolvedValue({ id: 'cpn1', token: 'tok123' }) },
      couponGrant: { create: vi.fn().mockResolvedValue({ id: 'g1' }) },
    };
    (deps.prisma as any).$transaction = vi.fn(async (fn: any) => fn(tx));
    return tx;
  }

  it('模板不可用 → 整批拒绝 fail-closed（NotFoundBusinessException），不建任何券', async () => {
    const deps = buildDeps();
    const svc = buildService(deps);
    await expect(svc.grantToUsers('tpl-x', ['u1'], 'a1')).rejects.toThrow(
      NotFoundBusinessException,
    );
    expect(deps.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('模板绑定商品属仅展示分类（displayOnly）→ 整批拒绝发券', async () => {
    const deps = buildDeps();
    stubTemplate(deps, {
      product: { coverImage: null, categoryRef: { displayOnly: true } },
    });
    const svc = buildService(deps);
    await expect(svc.grantToUsers('tpl1', ['u1'], 'a1')).rejects.toThrow(
      '门店产品仅展示，暂不支持购买',
    );
    expect(deps.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('模板校验口径：ACTIVE 且未删才可发（draft/下架/已删整批拒绝）', async () => {
    const deps = buildDeps();
    const svc = buildService(deps);
    await svc.grantToUsers('tpl1', ['u1'], 'a1').catch(() => {});
    expect(deps.prisma.couponTemplate.findFirst).toHaveBeenCalledWith({
      where: { id: 'tpl1', status: 'ACTIVE', deletedAt: null },
      select: expect.anything(),
    });
  });

  it('成功发放：券 userId=null + issuedVia=ADMIN_BATCH + 发放单 sourceRef=admin:<adminId>，逐人通知', async () => {
    const deps = buildDeps();
    stubTemplate(deps);
    deps.prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    const tx = stubCreateTx(deps);
    const svc = buildService(deps);
    const out = await svc.grantToUsers('tpl1', ['u1'], 'a1');
    expect(tx.coupon.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        templateId: 'tpl1',
        userId: null,
        issuedVia: 'ADMIN_BATCH',
        expireAt: expect.any(Date),
      }),
      select: { id: true, token: true },
    });
    expect(tx.couponGrant.create).toHaveBeenCalledWith({
      data: {
        couponId: 'cpn1',
        ownerUserId: 'u1',
        sourceChannel: 'ADMIN_BATCH',
        sourceRef: 'admin:a1',
      },
      select: { id: true },
    });
    expect(out).toMatchObject({ granted: 1, skipped: 0 });
    expect(out.results[0]).toMatchObject({ userId: 'u1', ok: true, couponToken: 'tok123' });
    expect(deps.grantNotify.notifyGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        grantId: 'g1',
        userId: 'u1',
        couponToken: 'tok123',
        templateName: '新人礼券',
        coverImage: 'images/x.png',
        expireAt: expect.any(Date),
      }),
    );
  });

  it('单用户失败：用户不存在 → 逐人跳过标注 failReason，不影响其余用户', async () => {
    const deps = buildDeps();
    stubTemplate(deps);
    deps.prisma.user.findUnique
      .mockResolvedValueOnce(null) // u-missing
      .mockResolvedValue({ id: 'u1' });
    const tx = stubCreateTx(deps);
    const svc = buildService(deps);
    const out = await svc.grantToUsers('tpl1', ['u-missing', 'u1'], 'a1');
    expect(out.granted).toBe(1);
    expect(out.skipped).toBe(1);
    expect(out.results[0]).toMatchObject({
      userId: 'u-missing',
      ok: false,
      failReason: '用户不存在',
    });
    expect(out.results[1]).toMatchObject({ userId: 'u1', ok: true });
    expect(tx.coupon.create).toHaveBeenCalledTimes(1);
  });

  it('单用户失败：totalCount 剩余不足 → 逐人跳过（逐人检查剩余，含本批已发出）', async () => {
    const deps = buildDeps();
    stubTemplate(deps, { totalCount: 1 });
    deps.prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    deps.prisma.coupon.count
      .mockResolvedValueOnce(0) // 第一个用户：剩余 1 可发
      .mockResolvedValueOnce(1); // 第二个用户：已用尽
    const tx = stubCreateTx(deps);
    const svc = buildService(deps);
    const out = await svc.grantToUsers('tpl1', ['u1', 'u2'], 'a1');
    expect(out.granted).toBe(1);
    expect(out.skipped).toBe(1);
    expect(out.results[1]).toMatchObject({
      userId: 'u2',
      ok: false,
      failReason: '兑换卡模板发放上限已用尽',
    });
    expect(tx.coupon.create).toHaveBeenCalledTimes(1);
  });

  it('同用户已有未领取券 → 允许发放但结果提示 hasPendingGrant', async () => {
    const deps = buildDeps();
    stubTemplate(deps);
    deps.prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    deps.prisma.couponGrant.findFirst.mockResolvedValue({ id: 'g0' });
    const tx = stubCreateTx(deps);
    const svc = buildService(deps);
    const out = await svc.grantToUsers('tpl1', ['u1'], 'a1');
    expect(out.results[0]).toMatchObject({ userId: 'u1', ok: true, hasPendingGrant: true });
    expect(tx.coupon.create).toHaveBeenCalledTimes(1);
  });

  it('通知失败不炸批量（非阻塞）：结果仍 ok=true', async () => {
    const deps = buildDeps();
    stubTemplate(deps);
    deps.prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    stubCreateTx(deps);
    deps.grantNotify.notifyGrant.mockRejectedValue(new Error('kf down'));
    const svc = buildService(deps);
    const out = await svc.grantToUsers('tpl1', ['u1'], 'a1');
    expect(out.results[0]).toMatchObject({ userId: 'u1', ok: true, couponToken: 'tok123' });
  });

  it('userIds 去重去空：重复/空白 id 只发一次', async () => {
    const deps = buildDeps();
    stubTemplate(deps);
    deps.prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    const tx = stubCreateTx(deps);
    const svc = buildService(deps);
    const out = await svc.grantToUsers('tpl1', ['u1', 'u1', '  ', ''], 'a1');
    expect(tx.coupon.create).toHaveBeenCalledTimes(1);
    expect(out.granted).toBe(1);
    expect(out.results).toHaveLength(1);
  });
});
