import { describe, expect, it } from 'vitest';
import {
  computeCouponExpireAt,
  evaluateMallDiscountCoupon,
  parseStringIdList,
} from './coupon-discount.util';

describe('coupon-discount.util', () => {
  const now = new Date('2027-01-10T10:00:00Z');
  const future = new Date('2027-01-20T10:00:00Z');
  const past = new Date('2027-01-01T10:00:00Z');

  it('computeCouponExpireAt 支持 RELATIVE_DAYS 与 FIXED_RANGE', () => {
    const rel = computeCouponExpireAt({ validityType: 'RELATIVE_DAYS', validDays: 7 }, now);
    expect(rel.toISOString()).toBe('2027-01-17T10:00:00.000Z');

    const fixed = computeCouponExpireAt(
      { validityType: 'FIXED_RANGE', validDays: 7, validEndAt: future },
      now,
    );
    expect(fixed.toISOString()).toBe(future.toISOString());
  });

  it('全场券：部分抵扣与 0 元免兑计算正确，且排除 displayOnly 商品', () => {
    const mixedLines = [
      {
        product: {
          id: 'p1',
          name: '精华液',
          priceFen: 19900,
          categoryId: 'cat1',
          categoryRef: { displayOnly: false },
        },
        quantity: 1,
      },
      {
        product: {
          id: 'p-store',
          name: '门店仅展示面霜',
          priceFen: 50000,
          categoryId: 'cat-store',
          categoryRef: { displayOnly: true },
        },
        quantity: 1,
      },
    ];

    // 含 displayOnly 行时，eligibleAmountFen 只计普通商品 19900
    const partial = evaluateMallDiscountCoupon({
      coupon: {
        id: 'c1',
        status: 'ISSUED',
        expireAt: future,
        template: {
          id: 't1',
          name: '满100减50',
          kind: 'MALL_DISCOUNT',
          applyScopeType: 'ALL',
          applyScopeIds: [],
          minOrderFen: 10000,
          discountFen: 5000,
          validityType: 'RELATIVE_DAYS',
          validStartAt: null,
          validEndAt: null,
        },
      },
      lines: mixedLines,
      now,
    });
    expect(partial.usable).toBe(true);
    expect(partial.eligibleAmountFen).toBe(19900);
    expect(partial.estimatedDiscountFen).toBe(5000);

    // 普通商品单 0 元免兑：面额 299 元 >= 199 元商品价 → 实付 0 元
    const free = evaluateMallDiscountCoupon({
      coupon: {
        id: 'c2',
        status: 'ISSUED',
        expireAt: future,
        template: {
          id: 't2',
          name: '指定商品免兑券',
          kind: 'MALL_DISCOUNT',
          applyScopeType: 'PRODUCT',
          applyScopeIds: ['p1'],
          minOrderFen: 0,
          discountFen: 29900,
          validityType: 'RELATIVE_DAYS',
          validStartAt: null,
          validEndAt: null,
        },
      },
      lines: [mixedLines[0]],
      now,
    });
    expect(free.usable).toBe(true);
    expect(free.estimatedDiscountFen).toBe(19900);
    expect(free.finalAmountFen).toBe(0);
  });

  it('校验指定分类/商品范围、门槛、未到起效时间与已过期', () => {
    const lines = [
      {
        product: { id: 'p1', name: '洁面', priceFen: 8000, categoryId: 'cat-a', categoryRef: null },
        quantity: 1,
      },
    ];

    const wrongCat = evaluateMallDiscountCoupon({
      coupon: {
        id: 'c1',
        status: 'ISSUED',
        expireAt: future,
        template: {
          id: 't1',
          name: '分类券',
          kind: 'MALL_DISCOUNT',
          applyScopeType: 'CATEGORY',
          applyScopeIds: ['cat-b'],
          minOrderFen: 0,
          discountFen: 2000,
          validityType: 'RELATIVE_DAYS',
          validStartAt: null,
          validEndAt: null,
        },
      },
      lines,
      now,
    });
    expect(wrongCat.usable).toBe(false);
    expect(wrongCat.unusableReason).toBe('订单内无适用商品');

    const belowMin = evaluateMallDiscountCoupon({
      coupon: {
        id: 'c2',
        status: 'ISSUED',
        expireAt: future,
        template: {
          id: 't2',
          name: '满100减20',
          kind: 'MALL_DISCOUNT',
          applyScopeType: 'ALL',
          applyScopeIds: [],
          minOrderFen: 10000,
          discountFen: 2000,
          validityType: 'RELATIVE_DAYS',
          validStartAt: null,
          validEndAt: null,
        },
      },
      lines,
      now,
    });
    expect(belowMin.usable).toBe(false);
    expect(belowMin.unusableReason).toContain('满 ¥100 可用');

    const notStarted = evaluateMallDiscountCoupon({
      coupon: {
        id: 'c3',
        status: 'ISSUED',
        expireAt: future,
        template: {
          id: 't3',
          name: '未开始券',
          kind: 'MALL_DISCOUNT',
          applyScopeType: 'ALL',
          applyScopeIds: [],
          minOrderFen: 0,
          discountFen: 2000,
          validityType: 'FIXED_RANGE',
          validStartAt: new Date('2027-01-12T00:00:00Z'),
          validEndAt: future,
        },
      },
      lines,
      now,
    });
    expect(notStarted.usable).toBe(false);
    expect(notStarted.unusableReason).toBe('未到使用时间');

    const expired = evaluateMallDiscountCoupon({
      coupon: {
        id: 'c4',
        status: 'ISSUED',
        expireAt: past,
        template: {
          id: 't4',
          name: '过期券',
          kind: 'MALL_DISCOUNT',
          applyScopeType: 'ALL',
          applyScopeIds: [],
          minOrderFen: 0,
          discountFen: 2000,
          validityType: 'RELATIVE_DAYS',
          validStartAt: null,
          validEndAt: null,
        },
      },
      lines,
      now,
    });
    expect(expired.usable).toBe(false);
    expect(expired.unusableReason).toBe('该优惠券已过期');
  });

  it('parseStringIdList 过滤非字符串与空白并去重', () => {
    expect(parseStringIdList(['a', ' a ', '', 123, 'b'])).toEqual(['a', 'b']);
    expect(parseStringIdList(null)).toEqual([]);
  });
});
