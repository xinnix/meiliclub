import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessException } from '../../../core/exceptions';
import { STORE_COUPON_ERRORS, StoreCouponClaimService } from './store-coupon-claim.service';

/**
 * 领取事务不变量（方案 §五）：
 * - 幂等：占用中活券直接返回既有结果，不重复建单/发事件
 * - 限领：perUserLimit 生效；超时退回的券复用同一实例（不占新额度）
 * - 门店范围：LIST 模式只允许 storeScopeIds 内门店
 * - 0 元到店单字段：STORE_COUPON / PAID / fulfillType=STORE_VISIT / 全额抵扣
 * - 0 元单不进积分/成长值链路（不写任何 ledger、不改用户累计）
 */

const template = {
  id: 't1',
  name: '屏障修护护理 60 分钟',
  productId: 'p1',
  validDays: 30,
  perUserLimit: 1,
  displayPriceFen: 39800,
  storeScopeType: 'ALL',
  storeScopeIds: null,
};

const store = {
  id: 's1',
  name: '滨江店',
  address: '滨江路 1 号',
  dealer: { externalId: 9 },
};

function defaultCouponRow(overrides: Record<string, any> = {}) {
  return {
    id: 'c1',
    status: 'ISSUED',
    expireAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    claimedStoreId: 's1',
    fulfillOrderId: 'o1',
    template: { id: 't1', name: template.name, displayPriceFen: 39800, validDays: 30 },
    ...overrides,
  };
}

function defaultOrderRow(overrides: Record<string, any> = {}) {
  return {
    id: 'o1',
    orderNo: 'WS20261207ABC001',
    status: 'PAID',
    totalAmountFen: 0,
    originalAmountFen: 39800,
    discountFen: 39800,
    fulfillType: 'STORE_VISIT',
    expireAt: new Date('2027-01-06T00:00:00Z'),
    store: { id: 's1', name: '滨江店', address: '滨江路 1 号' },
    ...overrides,
  };
}

function createCtx() {
  const prisma: any = {
    couponTemplate: { findFirst: vi.fn(async () => ({ ...template })) },
    store: { findFirst: vi.fn(async () => store) },
    coupon: {
      findFirst: vi.fn(async () => null as any),
      count: vi.fn(async () => 0),
      create: vi.fn(async () => ({ id: 'c1' })),
      updateMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async () => ({})),
      findUniqueOrThrow: vi.fn(async () => defaultCouponRow()),
    },
    order: {
      create: vi.fn(async () => ({ id: 'o1' })),
      findUniqueOrThrow: vi.fn(async () => defaultOrderRow()),
    },
    channelBinding: {
      findFirst: vi.fn(async () => ({ id: 'b1', storeId: 's1', storeStaffId: null })),
    },
    storeServiceItem: {
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async () => null),
    },
    // 0 元单不得触碰的链路（守卫断言用）
    growthValueLedger: { create: vi.fn() },
    pointsLedger: { create: vi.fn() },
    user: { update: vi.fn() },
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const events = { emit: vi.fn(async () => ({})) };
  const bindingService = {
    ensureStoreSlot: vi.fn(async () => ({
      bindingId: 'b1',
      storeId: 's1',
      created: true,
      filled: true,
    })),
  };
  const orderNoService = { generate: vi.fn(async () => 'WS20261207ABC001') };
  const settings = { get: vi.fn(() => 'test-secret') };
  const service = new StoreCouponClaimService(
    prisma,
    events as any,
    bindingService as any,
    orderNoService as any,
    settings as any,
  );
  return { service, prisma, events, bindingService, orderNoService, settings };
}

describe('StoreCouponClaimService.claim', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('领取成功：券/绑定/0 元到店单字段齐全 + 发事件', async () => {
    const result = await ctx.service.claim('u1', { templateId: 't1', storeId: 's1' });

    // 券落库字段
    expect(ctx.prisma.coupon.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          templateId: 't1',
          claimedUserId: 'u1',
          claimedStoreId: 's1',
          status: 'ISSUED',
          issuedVia: 'STORE_CLAIM',
        }),
      }),
    );
    expect(ctx.orderNoService.generate).toHaveBeenCalledTimes(1);

    // 0 元到店单字段（couponId 严禁复用；discountCouponId 才是到店单关联）
    const orderData = ctx.prisma.order.create.mock.calls[0][0].data;
    expect(orderData).toMatchObject({
      source: 'STORE_COUPON',
      status: 'PAID',
      storeId: 's1',
      userId: 'u1',
      unitPriceFen: 0,
      totalAmountFen: 0,
      originalAmountFen: 39800,
      discountFen: 39800,
      fulfillType: 'STORE_VISIT',
      discountCouponId: 'c1',
    });
    expect(orderData.couponId).toBeUndefined();
    expect(orderData.expireAt).toBeInstanceOf(Date);

    // 券回写 fulfillOrderId
    expect(ctx.prisma.coupon.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { fulfillOrderId: 'o1' },
    });

    // 绑定补写（复用 C1 service，门店槽位）
    expect(ctx.bindingService.ensureStoreSlot).toHaveBeenCalledWith(ctx.prisma, {
      userId: 'u1',
      storeId: 's1',
      dealerExternalId: 9,
    });

    // 事件契约
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'coupon.store_visit_claimed',
        userId: 'u1',
        dedupeKey: 'coupon-store-visit-claimed:o1',
        payload: expect.objectContaining({
          couponId: 'c1',
          templateId: 't1',
          storeId: 's1',
          orderId: 'o1',
          orderNo: 'WS20261207ABC001',
        }),
      }),
    );

    // 0 元单不进积分/成长值/累计消费链路
    expect(ctx.prisma.growthValueLedger.create).not.toHaveBeenCalled();
    expect(ctx.prisma.pointsLedger.create).not.toHaveBeenCalled();
    expect(ctx.prisma.user.update).not.toHaveBeenCalled();
    expect(result.order.totalAmountFen).toBe(0);
    expect(result.code).toBeTruthy();
  });

  it('幂等：已有占用中活券 → 返回既有订单，不重复建券/建单/发事件', async () => {
    ctx.prisma.coupon.findFirst.mockResolvedValue({
      id: 'c1',
      fulfillOrderId: 'o1',
    });

    const result = await ctx.service.claim('u1', { templateId: 't1', storeId: 's1' });

    expect(ctx.prisma.coupon.create).not.toHaveBeenCalled();
    expect(ctx.prisma.order.create).not.toHaveBeenCalled();
    expect(ctx.prisma.coupon.update).not.toHaveBeenCalled();
    expect(ctx.orderNoService.generate).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
    expect(result.order.id).toBe('o1');
  });

  it('限领：无活券且已达 perUserLimit → 拒绝', async () => {
    ctx.prisma.coupon.count.mockResolvedValue(1);

    await expect(
      ctx.service.claim('u1', { templateId: 't1', storeId: 's1' }),
    ).rejects.toMatchObject({ errorCode: STORE_COUPON_ERRORS.LIMIT_REACHED });
    expect(ctx.prisma.order.create).not.toHaveBeenCalled();
  });

  it('超时退回的券：复用同一实例重新挂单（不新建券、不占新额度、不续期原 expireAt）', async () => {
    const fixedExpireAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    ctx.prisma.coupon.findFirst
      .mockResolvedValueOnce(null) // live 查询
      .mockResolvedValueOnce({ id: 'c-old', expireAt: fixedExpireAt }); // 退回券
    ctx.prisma.coupon.findUniqueOrThrow.mockResolvedValue(
      defaultCouponRow({ id: 'c-old', fulfillOrderId: 'o1', expireAt: fixedExpireAt }),
    );

    await ctx.service.claim('u1', { templateId: 't1', storeId: 's1' });

    expect(ctx.prisma.coupon.count).not.toHaveBeenCalled();
    expect(ctx.prisma.coupon.create).not.toHaveBeenCalled();
    expect(ctx.prisma.coupon.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'c-old',
        status: 'ISSUED',
        fulfillOrderId: null,
        expireAt: { gt: expect.any(Date) },
      },
      data: { claimedUserId: 'u1', claimedStoreId: 's1' },
    });
    expect(ctx.prisma.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ expireAt: fixedExpireAt }),
      }),
    );
    expect(ctx.events.emit).toHaveBeenCalledTimes(1);
  });

  it('门店不在 LIST 范围 → 拒绝（事务前拦截）', async () => {
    ctx.prisma.couponTemplate.findFirst.mockResolvedValue({
      ...template,
      storeScopeType: 'LIST',
      storeScopeIds: ['s-other'],
    });

    await expect(
      ctx.service.claim('u1', { templateId: 't1', storeId: 's1' }),
    ).rejects.toMatchObject({ errorCode: STORE_COUPON_ERRORS.STORE_OUT_OF_SCOPE });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('模板关联服务且该服务配置了适用门店：所选门店不在适用门店 → 拒绝', async () => {
    ctx.prisma.couponTemplate.findFirst.mockResolvedValue({
      ...template,
      serviceItemId: 'si1',
    });
    ctx.prisma.storeServiceItem.count.mockResolvedValue(2);
    ctx.prisma.storeServiceItem.findFirst.mockResolvedValue(null);

    await expect(
      ctx.service.claim('u1', { templateId: 't1', storeId: 's1' }),
    ).rejects.toMatchObject({ errorCode: STORE_COUPON_ERRORS.STORE_OUT_OF_SCOPE });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.prisma.storeServiceItem.count).toHaveBeenCalledWith({
      where: { serviceItemId: 'si1', status: 'ACTIVE' },
    });
  });

  it('模板关联服务且所选门店在适用门店内 → 允许领取', async () => {
    ctx.prisma.couponTemplate.findFirst.mockResolvedValue({
      ...template,
      serviceItemId: 'si1',
    });
    ctx.prisma.storeServiceItem.count.mockResolvedValue(2);
    ctx.prisma.storeServiceItem.findFirst.mockResolvedValue({ id: 'link1' });

    const result = await ctx.service.claim('u1', { templateId: 't1', storeId: 's1' });

    expect(ctx.prisma.storeServiceItem.findFirst).toHaveBeenCalledWith({
      where: { serviceItemId: 'si1', storeId: 's1', status: 'ACTIVE' },
      select: { id: true },
    });
    expect(result.order.totalAmountFen).toBe(0);
  });

  it('模板关联服务但该服务未配置适用门店（0 条关联）→ 保持不限制', async () => {
    ctx.prisma.couponTemplate.findFirst.mockResolvedValue({
      ...template,
      serviceItemId: 'si1',
    });
    ctx.prisma.storeServiceItem.count.mockResolvedValue(0);

    const result = await ctx.service.claim('u1', { templateId: 't1', storeId: 's1' });

    expect(ctx.prisma.storeServiceItem.findFirst).not.toHaveBeenCalled();
    expect(result.order.totalAmountFen).toBe(0);
  });

  it('storeScopeIds 与适用门店叠加：两者都需满足', async () => {
    ctx.prisma.couponTemplate.findFirst.mockResolvedValue({
      ...template,
      storeScopeType: 'LIST',
      storeScopeIds: ['s1'],
      serviceItemId: 'si1',
    });
    ctx.prisma.storeServiceItem.count.mockResolvedValue(1);
    ctx.prisma.storeServiceItem.findFirst.mockResolvedValue(null);

    await expect(
      ctx.service.claim('u1', { templateId: 't1', storeId: 's1' }),
    ).rejects.toMatchObject({ errorCode: STORE_COUPON_ERRORS.STORE_OUT_OF_SCOPE });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('模板非 STORE_VISIT/非 ACTIVE → 拒绝', async () => {
    ctx.prisma.couponTemplate.findFirst.mockResolvedValue(null);

    await expect(
      ctx.service.claim('u1', { templateId: 't1', storeId: 's1' }),
    ).rejects.toBeInstanceOf(BusinessException);
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('券码密钥未配置 → 503', async () => {
    ctx.settings.get.mockReturnValue(undefined);

    await expect(
      ctx.service.claim('u1', { templateId: 't1', storeId: 's1' }),
    ).rejects.toMatchObject({ errorCode: STORE_COUPON_ERRORS.SECRET_MISSING });
  });

  it('到店券建单冻结门店、经销商与美容师归属快照，且 profitSharable=false', async () => {
    ctx.prisma.store.findFirst.mockResolvedValue({
      id: 's1',
      name: '滨江店',
      address: '滨江路 1 号',
      externalId: 1401,
      dealer: { externalId: 2401 },
    });
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      dealerExternalId: 9999,
      storeStaffId: 'staff_1',
      store: { id: 's1', externalId: 1401, dealer: { externalId: 2401 } },
      storeStaff: { externalId: 3401, isActive: true, storeId: 's1' },
    });

    await ctx.service.claim('u1', { templateId: 't1', storeId: 's1' });

    const orderData = ctx.prisma.order.create.mock.calls[0][0].data;
    expect(orderData).toMatchObject({
      source: 'STORE_COUPON',
      storeId: 's1',
      attributionStoreId: 's1',
      storeExternalId: 1401,
      dealerExternalId: 2401, // store.dealer 优先于 binding.dealerExternalId
      beauticianExternalId: 3401,
      profitSharable: false,
    });
  });

  it('到店券门店无 dealer 时 dealerExternalId 回落用户 ACTIVE 绑定的 dealerExternalId', async () => {
    ctx.prisma.store.findFirst.mockResolvedValue({
      id: 's1',
      name: '滨江店',
      address: '滨江路 1 号',
      externalId: 1402,
      dealer: null,
    });
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      id: 'b1',
      storeId: 's1',
      dealerExternalId: 2402,
      storeStaffId: 'staff_2',
      store: { id: 's1', externalId: 1402, dealer: null },
      storeStaff: { externalId: 3402, isActive: true, storeId: 's1' },
    });

    await ctx.service.claim('u1', { templateId: 't1', storeId: 's1' });

    const orderData = ctx.prisma.order.create.mock.calls[0][0].data;
    expect(orderData).toMatchObject({
      storeId: 's1',
      attributionStoreId: 's1',
      storeExternalId: 1402,
      dealerExternalId: 2402,
      beauticianExternalId: 3402,
      profitSharable: false,
    });
  });
});

describe('StoreCouponClaimService.listClaimableTemplates', () => {
  it('过滤已领满模板，返回剩余额度', async () => {
    const ctx = createCtx();
    ctx.prisma.couponTemplate.findMany = vi.fn(async () => [
      { ...template, product: { id: 'p1', name: '服务', coverImage: null } },
      { ...template, id: 't2', name: '小样券', product: null },
    ]);
    ctx.prisma.coupon.findMany = vi.fn(async () => [{ templateId: 't1' }]);

    const views = await ctx.service.listClaimableTemplates('u1');

    expect(ctx.prisma.couponTemplate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { kind: 'STORE_VISIT', status: 'ACTIVE', deletedAt: null },
      }),
    );
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ id: 't2', remaining: 1 });
  });

  it('带 serviceItemId：只查映射到该项目的 ACTIVE 到店券，已领满过滤不变', async () => {
    const ctx = createCtx();
    ctx.prisma.couponTemplate.findMany = vi.fn(async () => [
      {
        ...template,
        serviceItemId: 'si1',
        product: { id: 'p1', name: '服务', coverImage: null },
      },
      {
        ...template,
        id: 't2',
        serviceItemId: 'si1',
        name: '小样券',
        product: null,
      },
    ]);
    ctx.prisma.coupon.findMany = vi.fn(async () => [{ templateId: 't1' }]);

    const views = await ctx.service.listClaimableTemplates('u1', 'si1');

    expect(ctx.prisma.couponTemplate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          kind: 'STORE_VISIT',
          status: 'ACTIVE',
          deletedAt: null,
          serviceItemId: 'si1',
        },
      }),
    );
    expect(ctx.prisma.coupon.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ claimedUserId: 'u1' }) }),
    );
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ id: 't2', serviceItemId: 'si1', remaining: 1 });
  });

  it('带 serviceItemId 无匹配：返回空列表，不查已领额度', async () => {
    const ctx = createCtx();
    ctx.prisma.couponTemplate.findMany = vi.fn(async () => []);
    ctx.prisma.coupon.findMany = vi.fn(async () => []);

    const views = await ctx.service.listClaimableTemplates('u1', 'si-none');

    expect(views).toEqual([]);
    expect(ctx.prisma.coupon.findMany).not.toHaveBeenCalled();
  });
});

describe('StoreCouponClaimService.selectStoreForCoupon & cancelUnfulfilledOrder（先入包后选店）', () => {
  it('selectStoreForCoupon：放行 ARCHIVED 模板且严禁重置原 expireAt', async () => {
    const ctx = createCtx();
    const frozenExpireAt = new Date(Date.now() + 10 * 24 * 3600 * 1000);
    ctx.prisma.coupon.findUnique = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'c-pack',
        claimedUserId: 'u1',
        userId: null,
        template: {
          ...template,
          kind: 'STORE_VISIT',
          status: 'ARCHIVED',
          deletedAt: null,
          serviceItemId: null,
        },
      })
      .mockResolvedValueOnce({
        id: 'c-pack',
        status: 'ISSUED',
        expireAt: frozenExpireAt,
        claimedUserId: 'u1',
        userId: null,
        claimedStoreId: null,
        fulfillOrderId: null,
      });
    ctx.prisma.coupon.findUniqueOrThrow.mockResolvedValue(
      defaultCouponRow({ id: 'c-pack', expireAt: frozenExpireAt }),
    );

    const view = await ctx.service.selectStoreForCoupon('u1', 'c-pack', 's1');

    expect(view.order.totalAmountFen).toBe(0);
    expect(view.code).toBeTruthy();
    expect(ctx.prisma.coupon.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'c-pack',
        status: 'ISSUED',
        fulfillOrderId: null,
        expireAt: { gt: expect.any(Date) },
      },
      data: { claimedUserId: 'u1', claimedStoreId: 's1' },
    });
    expect(ctx.prisma.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ expireAt: frozenExpireAt }),
      }),
    );
  });

  it('cancelUnfulfilledOrder：未核销（PAID）取消并退回待选门店态；已核销（COMPLETED）拒绝撤销', async () => {
    const ctx = createCtx();
    ctx.prisma.order.findUnique = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'o-sv',
        orderNo: 'WS-SV-1',
        source: 'STORE_COUPON',
        fulfillType: 'STORE_VISIT',
        status: 'PAID',
        userId: 'u1',
        discountCouponId: 'c-pack',
        metadata: {},
      })
      .mockResolvedValueOnce({
        id: 'o-sv',
        orderNo: 'WS-SV-1',
        status: 'CANCELLED',
      });
    ctx.prisma.order.updateMany = vi.fn(async () => ({ count: 1 }));
    ctx.prisma.coupon.findUnique = vi.fn(async () => ({
      id: 'c-pack',
      status: 'ISSUED',
      expireAt: new Date(Date.now() + 86400_000),
      fulfillOrderId: 'o-sv',
    }));

    const res = await ctx.service.cancelUnfulfilledOrder('o-sv', '选错门店', { userId: 'u1' });
    expect(res?.status).toBe('CANCELLED');
    expect(ctx.prisma.coupon.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'c-pack', status: 'ISSUED' },
        data: expect.objectContaining({
          claimedStoreId: null,
          fulfillOrderId: null,
          status: 'ISSUED',
        }),
      }),
    );

    ctx.prisma.order.findUnique = vi.fn().mockResolvedValueOnce({
      id: 'o-done',
      orderNo: 'WS-SV-DONE',
      source: 'STORE_COUPON',
      fulfillType: 'STORE_VISIT',
      status: 'COMPLETED',
      userId: 'u1',
      discountCouponId: 'c-pack',
      metadata: {},
    });
    await expect(
      ctx.service.cancelUnfulfilledOrder('o-done', '想撤销', { userId: 'u1' }),
    ).rejects.toMatchObject({ errorCode: STORE_COUPON_ERRORS.ORDER_INVALID_STATUS });
  });
});
