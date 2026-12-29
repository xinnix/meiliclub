import { describe, expect, it, vi } from 'vitest';
import { WELCOME_GIFT_ERRORS, WelcomeGiftService } from './welcome-gift.service';

function makeTemplate(overrides: Record<string, any> = {}) {
  return {
    id: 'tpl-mall',
    name: '新人 50 元商城抵扣券',
    kind: 'MALL_DISCOUNT',
    status: 'ACTIVE',
    deletedAt: null,
    totalCount: 100,
    perUserLimit: 1,
    validDays: 15,
    validityType: 'RELATIVE_DAYS',
    validStartAt: null,
    validEndAt: null,
    discountFen: 5000,
    minOrderFen: 0,
    displayPriceFen: 5000,
    applyScopeType: 'ALL',
    applyScopeIds: [],
    productId: null,
    serviceItemId: null,
    product: null,
    serviceItem: null,
    _count: { coupons: 5 },
    ...overrides,
  };
}

function makePack(overrides: Record<string, any> = {}) {
  return {
    id: 'pack-1',
    name: '默认新人礼',
    title: '欢迎加入美丽俱乐部',
    subtitle: '内含商城抵扣券与到店体验券',
    coverImage: null,
    status: 'ACTIVE',
    eligibilityMode: 'ONCE_EVER',
    eligibilityDays: null,
    requirePhone: false,
    showHomePopup: true,
    showHomeEntry: true,
    startAt: null,
    endAt: null,
    createdAt: new Date('2027-01-01T00:00:00Z'),
    updatedAt: new Date('2027-01-02T00:00:00Z'),
    _count: { claims: 0 },
    items: [
      {
        id: 'item-1',
        packId: 'pack-1',
        couponTemplateId: 'tpl-mall',
        quantity: 1,
        sort: 0,
        couponTemplate: makeTemplate(),
      },
      {
        id: 'item-2',
        packId: 'pack-1',
        couponTemplateId: 'tpl-store',
        quantity: 1,
        sort: 1,
        couponTemplate: makeTemplate({
          id: 'tpl-store',
          name: '到店水光体验券',
          kind: 'STORE_VISIT',
          discountFen: 0,
          displayPriceFen: 39800,
          validDays: 30,
          serviceItemId: 'si-1',
          serviceItem: { id: 'si-1', name: '水光补水护理', coverImage: null, priceFen: 39800 },
        }),
      },
    ],
    ...overrides,
  };
}

function createCtx(overrides: Record<string, any> = {}) {
  const pack = 'pack' in overrides ? overrides.pack : makePack();
  let couponSeq = 0;
  const createdCoupons: any[] = [];

  const prisma: any = {
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
    welcomeGiftPack: {
      findUnique: vi.fn(async () => pack),
      findFirst: vi.fn(async () => pack),
      delete: vi.fn(async () => ({ id: 'pack-1' })),
    },
    welcomeGiftClaim: {
      findUnique: vi.fn(async () => overrides.existingClaim ?? null),
      findFirst: vi.fn(async () => overrides.phoneDupClaim ?? null),
      create: vi.fn(async ({ data }: any) => ({ id: 'claim-1', ...data })),
    },
    user: {
      findUnique: vi.fn(async () =>
        'user' in overrides
          ? overrides.user
          : { id: 'u1', phone: null, createdAt: new Date('2026-01-01T00:00:00Z') },
      ),
    },
    channelBinding: {
      findFirst: vi.fn(async () => overrides.binding ?? null),
    },
    order: {
      count: vi.fn(async () => overrides.paidCashOrderCount ?? 0),
    },
    coupon: {
      count: vi.fn(async (args: any) => {
        if (overrides.couponCountImpl) return overrides.couponCountImpl(args);
        return 0;
      }),
      create: vi.fn(async ({ data }: any) => {
        couponSeq += 1;
        const row = { id: `cpn-${couponSeq}`, token: data.token, ...data };
        createdCoupons.push(row);
        return { id: row.id, token: row.token };
      }),
      findMany: vi.fn(async ({ where }: any) => {
        const ids: string[] = where?.id?.in ?? [];
        return createdCoupons
          .filter((c) => ids.includes(c.id))
          .map((c) => ({
            ...c,
            template:
              pack.items.find((i: any) => i.couponTemplateId === c.templateId)?.couponTemplate ??
              makeTemplate(),
          }));
      }),
    },
    product: { findMany: vi.fn(async () => []) },
    productCategory: { findMany: vi.fn(async () => []) },
  };

  const service = new WelcomeGiftService(prisma);
  return { service, prisma, createdCoupons };
}

describe('WelcomeGiftService', () => {
  it('未登录可公开预览活跃新人礼；已登录返回 ELIGIBLE 与 boundStoreId', async () => {
    const ctx = createCtx({ binding: { storeId: 's-bound' } });

    const anon = await ctx.service.getActivePack(null);
    expect(anon.pack?.id).toBe('pack-1');
    expect(anon.claimStatus).toBeNull();
    expect(anon.pack?.items).toHaveLength(2);

    const authed = await ctx.service.getActivePack('u1');
    expect(authed.claimStatus).toBe('ELIGIBLE');
    expect(authed.boundStoreId).toBe('s-bound');
  });

  it('一键领取：同时发 MALL_DISCOUNT 与 STORE_VISIT，到店券先入包不选店并固化 expireAt', async () => {
    const ctx = createCtx();
    const res = await ctx.service.claimPack('u1', 'pack-1', 'WELCOME_CARD');

    expect(res.claimId).toBe('claim-1');
    expect(res.coupons).toHaveLength(2);
    expect(res.skipped).toEqual([]);
    expect(ctx.createdCoupons).toHaveLength(2);
    const storeCoupon = ctx.createdCoupons.find((c) => c.templateId === 'tpl-store');
    expect(storeCoupon.claimedStoreId).toBeNull();
    expect(storeCoupon.fulfillOrderId).toBeNull();
    expect(storeCoupon.issuedVia).toBe('WELCOME_GIFT');
    expect(storeCoupon.expireAt).toBeInstanceOf(Date);
    expect(ctx.prisma.welcomeGiftClaim.create).toHaveBeenCalledTimes(1);
  });

  it('幂等防重领：已领过该礼包拒绝再次领取', async () => {
    const ctx = createCtx({
      existingClaim: { id: 'claim-old', packId: 'pack-1', userId: 'u1' },
    });
    await expect(ctx.service.claimPack('u1', 'pack-1')).rejects.toMatchObject({
      errorCode: WELCOME_GIFT_ERRORS.ALREADY_CLAIMED,
    });
    expect(ctx.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('部分子券缺货/停用：跳过异常子券并正常发放其余可用券，同时落库 skippedItems', async () => {
    const pack = makePack({
      items: [
        {
          id: 'item-1',
          packId: 'pack-1',
          couponTemplateId: 'tpl-mall',
          quantity: 1,
          sort: 0,
          couponTemplate: makeTemplate(),
        },
        {
          id: 'item-2',
          packId: 'pack-1',
          couponTemplateId: 'tpl-archived',
          quantity: 1,
          sort: 1,
          couponTemplate: makeTemplate({
            id: 'tpl-archived',
            name: '已停用体验券',
            status: 'ARCHIVED',
          }),
        },
      ],
    });
    const ctx = createCtx({ pack });

    const res = await ctx.service.claimPack('u1', 'pack-1');
    expect(res.coupons).toHaveLength(1);
    expect(res.skipped).toEqual([
      {
        couponTemplateId: 'tpl-archived',
        templateName: '已停用体验券',
        reason: '券模板已停用',
      },
    ]);
    expect(ctx.prisma.welcomeGiftClaim.create).toHaveBeenCalledTimes(1);
  });

  it('全部子券均不可发（可发数为 0）：拒绝领取且不写 WelcomeGiftClaim（保护领取资格）', async () => {
    const pack = makePack({
      items: [
        {
          id: 'item-1',
          packId: 'pack-1',
          couponTemplateId: 'tpl-soldout',
          quantity: 1,
          sort: 0,
          couponTemplate: makeTemplate({
            id: 'tpl-soldout',
            name: '已领完券',
            totalCount: 10,
          }),
        },
      ],
    });
    const ctx = createCtx({
      pack,
      couponCountImpl: () => 10,
    });

    await expect(ctx.service.claimPack('u1', 'pack-1')).rejects.toMatchObject({
      errorCode: WELCOME_GIFT_ERRORS.ALL_UNAVAILABLE,
    });
    expect(ctx.prisma.welcomeGiftClaim.create).not.toHaveBeenCalled();
  });

  it('手机号防刷开关 requirePhone=true：未绑手机号返回 PHONE_REQUIRED；同手机号重领拒绝', async () => {
    const pack = makePack({ requirePhone: true });
    const ctxNoPhone = createCtx({ pack, user: { id: 'u1', phone: null, createdAt: new Date() } });
    await expect(ctxNoPhone.service.claimPack('u1', 'pack-1')).rejects.toMatchObject({
      errorCode: WELCOME_GIFT_ERRORS.PHONE_REQUIRED,
    });

    const ctxDupPhone = createCtx({
      pack,
      user: { id: 'u2', phone: '13800138000', createdAt: new Date() },
      phoneDupClaim: { id: 'claim-other' },
    });
    await expect(ctxDupPhone.service.claimPack('u2', 'pack-1')).rejects.toMatchObject({
      errorCode: WELCOME_GIFT_ERRORS.PHONE_ALREADY_CLAIMED,
    });
  });

  it('资格模式：ONCE_EVER 放行老客；NO_PAID_ORDER 拦截有现金实付单用户；REGISTERED_WITHIN_DAYS 拦截超期老客', async () => {
    const ctxOnceEver = createCtx({
      pack: makePack({ eligibilityMode: 'ONCE_EVER' }),
      paidCashOrderCount: 5,
    });
    const ok = await ctxOnceEver.service.claimPack('u1', 'pack-1');
    expect(ok.coupons).toHaveLength(2);

    const ctxNoPaid = createCtx({
      pack: makePack({ eligibilityMode: 'NO_PAID_ORDER' }),
      paidCashOrderCount: 1,
    });
    await expect(ctxNoPaid.service.claimPack('u1', 'pack-1')).rejects.toMatchObject({
      errorCode: WELCOME_GIFT_ERRORS.INELIGIBLE,
    });

    const ctxRegDays = createCtx({
      pack: makePack({ eligibilityMode: 'REGISTERED_WITHIN_DAYS', eligibilityDays: 7 }),
      user: { id: 'u1', phone: null, createdAt: new Date(Date.now() - 30 * 24 * 3600 * 1000) },
    });
    await expect(ctxRegDays.service.claimPack('u1', 'pack-1')).rejects.toMatchObject({
      errorCode: WELCOME_GIFT_ERRORS.INELIGIBLE,
    });
  });

  it('已有领取记录的新人礼禁止物理删除', async () => {
    const ctx = createCtx({ pack: makePack({ _count: { claims: 3 } }) });
    await expect(ctx.service.remove('pack-1')).rejects.toMatchObject({
      errorCode: WELCOME_GIFT_ERRORS.PACK_HAS_CLAIMS,
    });
    expect(ctx.prisma.welcomeGiftPack.delete).not.toHaveBeenCalled();
  });
});
