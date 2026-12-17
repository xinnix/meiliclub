import { describe, expect, it } from 'vitest';
import { calculateProfitSharing, type ProfitSharingRuleLike } from './profit-sharing.engine';

const NOW = new Date('2026-12-16T10:00:00Z');

function rule(
  overrides: Partial<ProfitSharingRuleLike> & { id?: string } = {},
): ProfitSharingRuleLike {
  return {
    id: overrides.id ?? 'r1',
    beneficiary: overrides.beneficiary ?? 'DEALER',
    scope: overrides.scope ?? 'DEFAULT',
    category: overrides.category ?? null,
    productId: overrides.productId ?? null,
    rateBps: overrides.rateBps ?? 0,
    enabled: overrides.enabled ?? true,
    effectiveFrom: overrides.effectiveFrom ?? null,
    effectiveTo: overrides.effectiveTo ?? null,
  };
}

const attribution = {
  attributionStoreId: 'store1',
  storeExternalId: 101,
  dealerExternalId: 201,
};

describe('calculateProfitSharing 算账纯函数', () => {
  it('默认规则：按基数分别算经销商/门店，品牌得余款', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        productId: 'p1',
        productCategory: '精华',
        now: NOW,
      },
      [
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 1000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 500 }),
      ],
    );

    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 10000,
      dealerRateBps: 1000,
      dealerAmountFen: 1000,
      storeRateBps: 500,
      storeAmountFen: 500,
      brandAmountFen: 8500,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      unattributed: false,
      storeCoupon: false,
      capBps: 5000,
      dealer: { id: 'd', scope: 'DEFAULT', rateBps: 1000 },
      store: { id: 's', scope: 'DEFAULT', rateBps: 500 },
    });
  });

  it('优先级 PRODUCT > CATEGORY > DEFAULT', () => {
    const rules = [
      rule({ id: 'd-default', beneficiary: 'DEALER', scope: 'DEFAULT', rateBps: 100 }),
      rule({
        id: 'd-cat',
        beneficiary: 'DEALER',
        scope: 'CATEGORY',
        category: '精华',
        rateBps: 200,
      }),
      rule({
        id: 'd-prod',
        beneficiary: 'DEALER',
        scope: 'PRODUCT',
        productId: 'p1',
        rateBps: 300,
      }),
      rule({ id: 's-default', beneficiary: 'STORE', scope: 'DEFAULT', rateBps: 100 }),
      rule({
        id: 's-cat',
        beneficiary: 'STORE',
        scope: 'CATEGORY',
        category: '精华',
        rateBps: 400,
      }),
    ];

    const withProduct = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        productId: 'p1',
        productCategory: '精华',
        now: NOW,
      },
      rules,
      5000,
    );
    expect(withProduct.result).toMatchObject({ dealerRateBps: 300, storeRateBps: 400 });
    expect(withProduct.result!.ruleSnapshot.dealer?.scope).toBe('PRODUCT');
    expect(withProduct.result!.ruleSnapshot.store?.scope).toBe('CATEGORY');

    const categoryOnly = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        productId: 'p2',
        productCategory: '精华',
        now: NOW,
      },
      rules,
      5000,
    );
    expect(categoryOnly.result).toMatchObject({ dealerRateBps: 200, storeRateBps: 400 });

    const defaultOnly = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        productId: 'p3',
        productCategory: '面霜',
        now: NOW,
      },
      rules,
      5000,
    );
    expect(defaultOnly.result).toMatchObject({ dealerRateBps: 100, storeRateBps: 100 });
    expect(defaultOnly.result!.ruleSnapshot.dealer?.scope).toBe('DEFAULT');
  });

  it('生效期：未生效/已过期规则不命中；停用规则不命中', () => {
    const future = rule({
      id: 'd-future',
      beneficiary: 'DEALER',
      scope: 'PRODUCT',
      productId: 'p1',
      rateBps: 3000,
      effectiveFrom: new Date('2026-12-17T00:00:00Z'),
    });
    const expired = rule({
      id: 's-expired',
      beneficiary: 'STORE',
      scope: 'DEFAULT',
      rateBps: 2000,
      effectiveTo: new Date('2026-12-15T00:00:00Z'),
    });
    const disabled = rule({
      id: 'd-disabled',
      beneficiary: 'DEALER',
      scope: 'DEFAULT',
      rateBps: 2500,
      enabled: false,
    });

    const res = calculateProfitSharing(
      { source: 'MINIAPP', totalAmountFen: 10000, attribution, productId: 'p1', now: NOW },
      [future, expired, disabled],
    );
    expect(res.result).toMatchObject({
      dealerRateBps: 0,
      storeRateBps: 0,
      dealerAmountFen: 0,
      storeAmountFen: 0,
      brandAmountFen: 10000,
    });
    expect(res.result!.ruleSnapshot.dealer).toBeNull();
    expect(res.result!.ruleSnapshot.store).toBeNull();
  });

  it('生效期内规则命中', () => {
    const active = rule({
      id: 'd-active',
      beneficiary: 'DEALER',
      scope: 'DEFAULT',
      rateBps: 800,
      effectiveFrom: new Date('2026-12-01T00:00:00Z'),
      effectiveTo: new Date('2026-12-31T23:59:59Z'),
    });
    const res = calculateProfitSharing(
      { source: 'MINIAPP', totalAmountFen: 10000, attribution, now: NOW },
      [active],
    );
    expect(res.result).toMatchObject({ dealerRateBps: 800, dealerAmountFen: 800 });
  });

  it('单侧归属：只有经销商只算经销商，门店为 0；只有门店反之', () => {
    const rules = [
      rule({ id: 'd', beneficiary: 'DEALER', rateBps: 1000 }),
      rule({ id: 's', beneficiary: 'STORE', rateBps: 500 }),
    ];
    const dealerOnly = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { attributionStoreId: null, storeExternalId: null, dealerExternalId: 201 },
        now: NOW,
      },
      rules,
    );
    expect(dealerOnly.result).toMatchObject({
      dealerAmountFen: 1000,
      storeAmountFen: 0,
      storeRateBps: 0,
      brandAmountFen: 9000,
    });

    const storeOnly = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: {
          attributionStoreId: 'store1',
          storeExternalId: null,
          dealerExternalId: null,
        },
        now: NOW,
      },
      rules,
    );
    expect(storeOnly.result).toMatchObject({
      dealerAmountFen: 0,
      dealerRateBps: 0,
      storeAmountFen: 500,
      brandAmountFen: 9500,
    });
  });

  it('无归属订单：仍记账，经销商店铺 0，品牌得全部，snapshot unattributed=true', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 9900,
        attribution: { attributionStoreId: null, storeExternalId: null, dealerExternalId: null },
        productId: 'p1',
        productCategory: '精华',
        now: NOW,
      },
      [
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 1000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 500 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 9900,
      dealerAmountFen: 0,
      storeAmountFen: 0,
      brandAmountFen: 9900,
    });
    expect(res.result!.ruleSnapshot.unattributed).toBe(true);
  });

  it('超过上限（默认 5000）拒绝记账并返回 CAP_EXCEEDED', () => {
    const res = calculateProfitSharing(
      { source: 'MINIAPP', totalAmountFen: 10000, attribution, now: NOW },
      [
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 3000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 2500 }),
      ],
      5000,
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({
      code: 'CAP_EXCEEDED',
      details: { dealerRateBps: 3000, storeRateBps: 2500, capBps: 5000 },
    });
  });

  it('可调上限：合计不超自定义 cap 时通过，超过时拒绝', () => {
    const rules = [
      rule({ id: 'd', beneficiary: 'DEALER', rateBps: 1000 }),
      rule({ id: 's', beneficiary: 'STORE', rateBps: 1500 }),
    ];
    const pass = calculateProfitSharing(
      { source: 'MINIAPP', totalAmountFen: 10000, attribution, now: NOW },
      rules,
      3000,
    );
    expect(pass.ok).toBe(true);
    expect(pass.result!.ruleSnapshot.capBps).toBe(3000);

    const reject = calculateProfitSharing(
      { source: 'MINIAPP', totalAmountFen: 10000, attribution, now: NOW },
      rules,
      2000,
    );
    expect(reject.ok).toBe(false);
    expect(reject.error?.code).toBe('CAP_EXCEEDED');
  });

  it('到店券单：只结门店 = StoreSettlementRecord.amountFen，经销商/品牌 0，不套比例规则', () => {
    const res = calculateProfitSharing(
      {
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        attribution,
        productId: 'p1',
        productCategory: '精华',
        storeSettlementAmountFen: 5000,
        now: NOW,
      },
      [
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 2000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 5000,
      dealerRateBps: 0,
      dealerAmountFen: 0,
      storeRateBps: 0,
      storeAmountFen: 5000,
      brandAmountFen: 0,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      storeCoupon: true,
      dealer: null,
      store: null,
    });
  });

  it('有 StoreSettlementRecord 即按到店券口径（即使 source 非 STORE_COUPON）', () => {
    const res = calculateProfitSharing(
      {
        source: 'STORE',
        totalAmountFen: 9999,
        attribution,
        storeSettlementAmountFen: 3000,
        now: NOW,
      },
      [rule({ id: 'd', beneficiary: 'DEALER', rateBps: 1000 })],
    );
    expect(res.result).toMatchObject({
      calcBaseFen: 3000,
      dealerAmountFen: 0,
      storeAmountFen: 3000,
      brandAmountFen: 0,
    });
  });

  it('金额向下取整：品牌 = 基数 - 经销商 - 门店', () => {
    const res = calculateProfitSharing(
      { source: 'MINIAPP', totalAmountFen: 999, attribution, now: NOW },
      [
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 333 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 333 }),
      ],
    );
    // 999 * 0.0333 = 33.2667 → 33; brand = 999 - 33 - 33 = 933
    expect(res.result).toMatchObject({
      dealerAmountFen: 33,
      storeAmountFen: 33,
      brandAmountFen: 933,
    });
  });

  it('非法基数返回 INVALID_BASE', () => {
    const res = calculateProfitSharing(
      { source: 'MINIAPP', totalAmountFen: -1, attribution, now: NOW },
      [],
    );
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('INVALID_BASE');
  });

  it('floor 取整边界：4999.5 分向下取 4999，不四舍五入进位', () => {
    // 10001 * 0.5 = 5000.5 → floor 5000；不得 round 成 5001
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10001,
        attribution,
        payeeType: 'BRAND',
        now: NOW,
      },
      [rule({ id: 'd', beneficiary: 'DEALER', rateBps: 5000 })],
      5000,
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'BRAND',
      dealerAmountFen: 5000,
      storeAmountFen: 0,
      brandAmountFen: 5001,
    });
  });

  it('30/20/50（payeeType=STORE）：100.00 元 → 品牌 3000 / 经销商 2000 / 门店 5000', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({ id: 'b', beneficiary: 'BRAND', rateBps: 3000 }),
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 5000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 10000,
      payeeType: 'STORE',
      brandAmountFen: 3000,
      dealerAmountFen: 2000,
      storeAmountFen: 5000,
      dealerRateBps: 2000,
      storeRateBps: 0,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      payeeType: 'STORE',
      brand: { id: 'b', rateBps: 3000 },
      dealer: { id: 'd', rateBps: 2000 },
      store: { id: 's', rateBps: 5000 },
    });
  });

  it('30/20/50（payeeType=STORE）：99.99 元 9999 分 floor 边界 → 2999 / 1999 / 5001', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 9999,
        attribution,
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({ id: 'b', beneficiary: 'BRAND', rateBps: 3000 }),
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 5000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 2999,
      dealerAmountFen: 1999,
      storeAmountFen: 5001,
    });
  });

  it('30/20/50（payeeType=STORE）：1 分钱 → 品牌 0 / 经销商 0 / 门店 1', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 1,
        attribution,
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({ id: 'b', beneficiary: 'BRAND', rateBps: 3000 }),
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 5000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 0,
      dealerAmountFen: 0,
      storeAmountFen: 1,
    });
  });

  it('payeeType=STORE 超限：品牌 3000 + 经销商 2500 > 5000 → CAP_EXCEEDED', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({ id: 'b', beneficiary: 'BRAND', rateBps: 3000 }),
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2500 }),
      ],
      5000,
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({
      code: 'CAP_EXCEEDED',
      details: { payeeType: 'STORE', brandRateBps: 3000, dealerRateBps: 2500, capBps: 5000 },
    });
  });

  it('payeeType=STORE 无 BRAND 规则：品牌 0，经销商按规则，门店得余款', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 5000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 0,
      dealerAmountFen: 2000,
      storeAmountFen: 8000,
    });
    expect(res.result!.ruleSnapshot.brand).toBeNull();
  });

  it('payeeType=STORE 无经销商归属：dealer=0，品牌按规则，门店得余款', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: {
          attributionStoreId: 'store1',
          storeExternalId: null,
          dealerExternalId: null,
        },
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({ id: 'b', beneficiary: 'BRAND', rateBps: 3000 }),
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 3000,
      dealerAmountFen: 0,
      storeAmountFen: 7000,
    });
  });

  it('30/20/50 规则下 payeeType=BRAND（回落品牌收款）：dealer+store=7000 > 5000 → CAP_EXCEEDED', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        payeeType: 'BRAND',
        now: NOW,
      },
      [
        rule({ id: 'b', beneficiary: 'BRAND', rateBps: 3000 }),
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 5000 }),
      ],
      5000,
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({
      code: 'CAP_EXCEEDED',
      details: { dealerRateBps: 2000, storeRateBps: 5000, capBps: 5000 },
    });
  });

  it('payeeType=BRAND 时 BRAND 规则不参与且不报错（品牌=余款）', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        payeeType: 'BRAND',
        now: NOW,
      },
      [
        rule({ id: 'b', beneficiary: 'BRAND', rateBps: 3000 }),
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'BRAND',
      dealerAmountFen: 2000,
      storeAmountFen: 0,
      brandAmountFen: 8000,
    });
    expect(res.result!.ruleSnapshot.brand).toBeNull();
  });

  it('直营同主体店（payeeType=BRAND, storeIsDirectOperated=true）：不给 STORE 份额，经销商照分，品牌得余款', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, storeIsDirectOperated: true },
        payeeType: 'BRAND',
        now: NOW,
      },
      [
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
        rule({ id: 's', beneficiary: 'STORE', rateBps: 5000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'BRAND',
      dealerAmountFen: 2000,
      storeAmountFen: 0,
      storeRateBps: 0,
      brandAmountFen: 8000,
    });
    expect(res.result!.ruleSnapshot.store).toBeNull();
  });

  it('到店券单 payeeType=STORE：原样只结门店，brand=dealer=0，不套比例规则', () => {
    const res = calculateProfitSharing(
      {
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        attribution,
        storeSettlementAmountFen: 5000,
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({ id: 'b', beneficiary: 'BRAND', rateBps: 3000 }),
        rule({ id: 'd', beneficiary: 'DEALER', rateBps: 2000 }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 5000,
      payeeType: 'STORE',
      dealerAmountFen: 0,
      storeAmountFen: 5000,
      brandAmountFen: 0,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      storeCoupon: true,
      brand: null,
      dealer: null,
      store: null,
    });
  });
});
