import { describe, expect, it } from 'vitest';
import {
  CreateCouponTemplateSchema,
  CreateMiniappOrderSchema,
  CreateOrderRefundRequestSchema,
  CreateWelcomeGiftPackSchema,
  PreviewOrderCouponsSchema,
  RejectOrderRefundRequestSchema,
  SelectStoreForCouponSchema,
  WelcomeCardConfigSchema,
} from './index';

describe('WelcomeGift & MALL_DISCOUNT shared schemas', () => {
  it('CreateWelcomeGiftPackSchema 默认 ONCE_EVER + requirePhone=false', () => {
    const parsed = CreateWelcomeGiftPackSchema.parse({
      name: '2027 新人礼',
      title: '欢迎加入美丽俱乐部',
      items: [{ couponTemplateId: 'tpl-1' }],
    });
    expect(parsed.status).toBe('DRAFT');
    expect(parsed.eligibilityMode).toBe('ONCE_EVER');
    expect(parsed.requirePhone).toBe(false);
    expect(parsed.showHomePopup).toBe(true);
    expect(parsed.showHomeEntry).toBe(true);
    expect(parsed.items[0].quantity).toBe(1);
  });

  it('CreateWelcomeGiftPackSchema 校验重复模板、ACTIVE 空券项、REGISTERED_WITHIN_DAYS 天数与时间窗', () => {
    expect(
      CreateWelcomeGiftPackSchema.safeParse({
        name: '重复券',
        title: '标题',
        items: [{ couponTemplateId: 'tpl-1' }, { couponTemplateId: 'tpl-1' }],
      }).success,
    ).toBe(false);

    expect(
      CreateWelcomeGiftPackSchema.safeParse({
        name: '空启用',
        title: '标题',
        status: 'ACTIVE',
        items: [],
      }).success,
    ).toBe(false);

    expect(
      CreateWelcomeGiftPackSchema.safeParse({
        name: '新注册未填天数',
        title: '标题',
        eligibilityMode: 'REGISTERED_WITHIN_DAYS',
        items: [],
      }).success,
    ).toBe(false);

    expect(
      CreateWelcomeGiftPackSchema.safeParse({
        name: '新注册7天',
        title: '标题',
        eligibilityMode: 'REGISTERED_WITHIN_DAYS',
        eligibilityDays: 7,
        items: [],
      }).success,
    ).toBe(true);

    expect(
      CreateWelcomeGiftPackSchema.safeParse({
        name: '非法时间窗',
        title: '标题',
        startAt: '2027-02-10T00:00:00Z',
        endAt: '2027-02-01T00:00:00Z',
        items: [],
      }).success,
    ).toBe(false);
  });

  it('CreateCouponTemplateSchema 校验 MALL_DISCOUNT 面额/适用范围/固定有效期与 REDEEM 商品', () => {
    expect(
      CreateCouponTemplateSchema.safeParse({
        name: '全场满100减50',
        kind: 'MALL_DISCOUNT',
        applyScopeType: 'ALL',
        minOrderFen: 10000,
        discountFen: 5000,
      }).success,
    ).toBe(true);

    expect(
      CreateCouponTemplateSchema.safeParse({
        name: '0元面额非法',
        kind: 'MALL_DISCOUNT',
        applyScopeType: 'ALL',
        discountFen: 0,
      }).success,
    ).toBe(false);

    expect(
      CreateCouponTemplateSchema.safeParse({
        name: '指定商品未填ids',
        kind: 'MALL_DISCOUNT',
        applyScopeType: 'PRODUCT',
        applyScopeIds: [],
        discountFen: 5000,
      }).success,
    ).toBe(false);

    expect(
      CreateCouponTemplateSchema.safeParse({
        name: '固定日期合法',
        kind: 'MALL_DISCOUNT',
        applyScopeType: 'PRODUCT',
        applyScopeIds: ['p1'],
        discountFen: 19900,
        validityType: 'FIXED_RANGE',
        validStartAt: '2027-01-01T00:00:00Z',
        validEndAt: '2027-01-31T23:59:59Z',
      }).success,
    ).toBe(true);

    expect(
      CreateCouponTemplateSchema.safeParse({
        name: '固定日期结束早于开始',
        kind: 'MALL_DISCOUNT',
        applyScopeType: 'ALL',
        discountFen: 1000,
        validityType: 'FIXED_RANGE',
        validStartAt: '2027-02-01T00:00:00Z',
        validEndAt: '2027-01-01T00:00:00Z',
      }).success,
    ).toBe(false);

    expect(
      CreateCouponTemplateSchema.safeParse({
        name: '兑换卡缺商品',
        kind: 'REDEEM',
      }).success,
    ).toBe(false);
  });

  it('WelcomeCardConfigSchema 支持 WELCOME_GIFT 卡型', () => {
    expect(WelcomeCardConfigSchema.safeParse({ kind: 'WELCOME_GIFT' }).success).toBe(true);
    expect(
      WelcomeCardConfigSchema.safeParse({
        kind: 'WELCOME_GIFT',
        welcomeGiftPackId: 'pack-1',
        title: '领取你的新人专属礼',
      }).success,
    ).toBe(true);
  });

  it('下单选券、选店与售后申请 Schema 校验', () => {
    expect(
      CreateMiniappOrderSchema.safeParse({
        addressId: 'addr-1',
        items: [{ productId: 'p1', quantity: 1 }],
        couponId: 'cpn-1',
      }).success,
    ).toBe(true);

    expect(
      PreviewOrderCouponsSchema.safeParse({
        items: [{ productId: 'p1', quantity: 2 }],
      }).success,
    ).toBe(true);

    expect(SelectStoreForCouponSchema.safeParse({ storeId: 's1' }).success).toBe(true);
    expect(SelectStoreForCouponSchema.safeParse({ storeId: '' }).success).toBe(false);

    expect(
      CreateOrderRefundRequestSchema.safeParse({ reason: '拍错了', note: '请尽快处理' }).success,
    ).toBe(true);
    expect(CreateOrderRefundRequestSchema.safeParse({ reason: '' }).success).toBe(false);

    expect(RejectOrderRefundRequestSchema.safeParse({ rejectReason: '已签收超期' }).success).toBe(
      true,
    );
    expect(RejectOrderRefundRequestSchema.safeParse({ rejectReason: '' }).success).toBe(false);
  });
});
