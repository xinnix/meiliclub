import { describe, expect, it } from 'vitest';
import {
  calculateProfitSharing,
  pickEffectiveRule,
  type ProfitSharingRuleLike,
} from './profit-sharing.engine';

const NOW = new Date('2026-12-16T10:00:00Z');

function rule(
  overrides: Partial<ProfitSharingRuleLike> & { id?: string } = {},
): ProfitSharingRuleLike {
  return {
    id: overrides.id ?? 'r1',
    scope: overrides.scope ?? 'DEFAULT',
    categoryId: overrides.categoryId ?? null,
    categoryName: overrides.categoryName ?? null,
    category: overrides.category ?? null,
    productId: overrides.productId ?? null,
    payeeType: overrides.payeeType ?? undefined,
    dealerRateBps: overrides.dealerRateBps ?? 0,
    storeRateBps: overrides.storeRateBps ?? 0,
    beauticianRateBps: overrides.beauticianRateBps ?? 0,
    brandRateBps: overrides.brandRateBps ?? 0,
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
  it('默认规则：一条规则四列比例分别算经销商/门店/美容师，品牌得余款', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        productId: 'p1',
        productCategory: '精华',
        now: NOW,
      },
      [rule({ id: 'r-default', dealerRateBps: 1000, storeRateBps: 500, beauticianRateBps: 200 })],
    );

    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 10000,
      dealerRateBps: 1000,
      dealerAmountFen: 1000,
      storeRateBps: 500,
      storeAmountFen: 500,
      beauticianRateBps: 200,
      beauticianAmountFen: 200,
      brandAmountFen: 8300,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      unattributed: false,
      storeCoupon: false,
      capBps: 5000,
      rule: {
        id: 'r-default',
        scope: 'DEFAULT',
        dealerRateBps: 1000,
        storeRateBps: 500,
        beauticianRateBps: 200,
        brandRateBps: 0,
      },
    });
  });

  it('优先级 PRODUCT > CATEGORY > DEFAULT：一次命中唯一规则，直接读四列', () => {
    const rules = [
      rule({ id: 'default', dealerRateBps: 100, storeRateBps: 100, beauticianRateBps: 50 }),
      rule({
        id: 'cat',
        scope: 'CATEGORY',
        category: '精华',
        dealerRateBps: 200,
        storeRateBps: 400,
        beauticianRateBps: 150,
      }),
      rule({
        id: 'prod',
        scope: 'PRODUCT',
        productId: 'p1',
        dealerRateBps: 300,
        storeRateBps: 450,
        beauticianRateBps: 250,
      }),
    ];

    const withProduct = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        productId: 'p1',
        productCategory: '精华',
        now: NOW,
      },
      rules,
      5000,
    );
    expect(withProduct.result).toMatchObject({
      dealerRateBps: 300,
      storeRateBps: 450,
      beauticianRateBps: 250,
    });
    expect(withProduct.result!.ruleSnapshot.rule?.id).toBe('prod');
    expect(withProduct.result!.ruleSnapshot.rule?.scope).toBe('PRODUCT');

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
    expect(defaultOnly.result!.ruleSnapshot.rule?.scope).toBe('DEFAULT');
  });

  it('生效期：未生效/已过期规则不命中；停用规则不命中', () => {
    const future = rule({
      id: 'future',
      scope: 'PRODUCT',
      productId: 'p1',
      dealerRateBps: 3000,
      effectiveFrom: new Date('2026-12-17T00:00:00Z'),
    });
    const expired = rule({
      id: 'expired',
      scope: 'DEFAULT',
      storeRateBps: 2000,
      effectiveTo: new Date('2026-12-15T00:00:00Z'),
    });
    const disabled = rule({
      id: 'disabled',
      scope: 'DEFAULT',
      dealerRateBps: 2500,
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
    expect(res.result!.ruleSnapshot.rule).toBeNull();
  });

  it('生效期内规则命中', () => {
    const active = rule({
      id: 'active',
      scope: 'DEFAULT',
      dealerRateBps: 800,
      effectiveFrom: new Date('2026-12-01T00:00:00Z'),
      effectiveTo: new Date('2026-12-31T23:59:59Z'),
    });
    const res = calculateProfitSharing(
      { source: 'MINIAPP', totalAmountFen: 10000, attribution, now: NOW },
      [active],
    );
    expect(res.result).toMatchObject({ dealerRateBps: 800, dealerAmountFen: 800 });
  });

  it('单侧归属：只有经销商只算经销商，门店为 0；只有门店反之；无美容师归属则美容师 0', () => {
    const rules = [
      rule({ id: 'r', dealerRateBps: 1000, storeRateBps: 500, beauticianRateBps: 300 }),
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
      beauticianAmountFen: 0,
      beauticianRateBps: 0,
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
      beauticianAmountFen: 0,
      brandAmountFen: 9500,
    });
  });

  it('无归属订单：仍记账，各级 0，品牌得全部，snapshot unattributed=true', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 9900,
        attribution: { attributionStoreId: null, storeExternalId: null, dealerExternalId: null },
        productId: 'p1',
        productCategory: '精华',
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1000, storeRateBps: 500, beauticianRateBps: 300 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 9900,
      dealerAmountFen: 0,
      storeAmountFen: 0,
      beauticianAmountFen: 0,
      brandAmountFen: 9900,
    });
    expect(res.result!.ruleSnapshot.unattributed).toBe(true);
  });

  it('仅美容师归属：无经销商/门店，美容师照分，品牌得余款，unattributed=false', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: {
          attributionStoreId: null,
          storeExternalId: null,
          dealerExternalId: null,
          beauticianExternalId: 301,
        },
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1000, storeRateBps: 500, beauticianRateBps: 300 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      dealerAmountFen: 0,
      storeAmountFen: 0,
      beauticianRateBps: 300,
      beauticianAmountFen: 300,
      brandAmountFen: 9700,
    });
    expect(res.result!.ruleSnapshot.unattributed).toBe(false);
  });

  it('超过上限（默认 5000）拒绝记账并返回 CAP_EXCEEDED（含美容师合计）', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 3000, storeRateBps: 1500, beauticianRateBps: 1000 })],
      5000,
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({
      code: 'CAP_EXCEEDED',
      details: {
        dealerRateBps: 3000,
        storeRateBps: 1500,
        beauticianRateBps: 1000,
        capBps: 5000,
      },
    });
  });

  it('可调上限：合计不超自定义 cap 时通过，超过时拒绝', () => {
    const rules = [rule({ id: 'r', dealerRateBps: 1000, storeRateBps: 1500 })];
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

  it('到店券单：只结门店 = StoreSettlementRecord.amountFen，经销商/品牌/美容师 0，不套比例规则', () => {
    const res = calculateProfitSharing(
      {
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        attribution: { ...attribution, beauticianExternalId: 301 },
        productId: 'p1',
        productCategory: '精华',
        storeSettlementAmountFen: 5000,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 2000, storeRateBps: 2000, beauticianRateBps: 1000 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 5000,
      dealerRateBps: 0,
      dealerAmountFen: 0,
      storeRateBps: 0,
      storeAmountFen: 5000,
      beauticianRateBps: 0,
      beauticianAmountFen: 0,
      brandAmountFen: 0,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      storeCoupon: true,
      rule: null,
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
      [rule({ id: 'r', dealerRateBps: 1000 })],
    );
    expect(res.result).toMatchObject({
      calcBaseFen: 3000,
      dealerAmountFen: 0,
      storeAmountFen: 3000,
      beauticianAmountFen: 0,
      brandAmountFen: 0,
    });
  });

  it('金额向下取整：品牌 = 基数 - 经销商 - 门店 - 美容师', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 999,
        attribution: { ...attribution, beauticianExternalId: 301 },
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 333, storeRateBps: 333, beauticianRateBps: 333 })],
    );
    // 999 * 0.0333 = 33.2667 → 33; brand = 999 - 33 - 33 - 33 = 900
    expect(res.result).toMatchObject({
      dealerAmountFen: 33,
      storeAmountFen: 33,
      beauticianAmountFen: 33,
      brandAmountFen: 900,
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

  it('floor 取整边界：5000.5 分向下取 5000，不四舍五入进位', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10001,
        attribution,
        payeeType: 'BRAND',
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 5000 })],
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

  it('payeeType=STORE：品牌/经销商/美容师各按列 floor，门店得余款，storeRateBps 不参与', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({
          id: 'r',
          brandRateBps: 1500,
          dealerRateBps: 1000,
          storeRateBps: 5000,
          beauticianRateBps: 500,
        }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 10000,
      payeeType: 'STORE',
      brandAmountFen: 1500,
      dealerAmountFen: 1000,
      beauticianAmountFen: 500,
      storeAmountFen: 7000,
      dealerRateBps: 1000,
      storeRateBps: 0,
      beauticianRateBps: 500,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      payeeType: 'STORE',
      rule: {
        id: 'r',
        brandRateBps: 1500,
        dealerRateBps: 1000,
        storeRateBps: 5000,
        beauticianRateBps: 500,
      },
    });
  });

  it('payeeType=STORE：99.99 元 9999 分 floor 边界 → 品牌 1499 / 经销商 999 / 美容师 499 / 门店 7002', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 9999,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'STORE',
        now: NOW,
      },
      [rule({ id: 'r', brandRateBps: 1500, dealerRateBps: 1000, beauticianRateBps: 500 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 1499,
      dealerAmountFen: 999,
      beauticianAmountFen: 499,
      storeAmountFen: 7002,
    });
  });

  it('payeeType=STORE：1 分钱 → 品牌 0 / 经销商 0 / 美容师 0 / 门店 1', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 1,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'STORE',
        now: NOW,
      },
      [rule({ id: 'r', brandRateBps: 1500, dealerRateBps: 1000, beauticianRateBps: 500 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 0,
      dealerAmountFen: 0,
      beauticianAmountFen: 0,
      storeAmountFen: 1,
    });
  });

  it('payeeType=STORE 超限：品牌 + 经销商 + 美容师 > 5000 → CAP_EXCEEDED', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'STORE',
        now: NOW,
      },
      [rule({ id: 'r', brandRateBps: 3000, dealerRateBps: 1500, beauticianRateBps: 1000 })],
      5000,
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({
      code: 'CAP_EXCEEDED',
      details: {
        payeeType: 'STORE',
        brandRateBps: 3000,
        dealerRateBps: 1500,
        beauticianRateBps: 1000,
        capBps: 5000,
      },
    });
  });

  it('payeeType=STORE 无美容师归属：美容师 0，其余照规则，门店得余款', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        payeeType: 'STORE',
        now: NOW,
      },
      [rule({ id: 'r', brandRateBps: 1500, dealerRateBps: 1000, beauticianRateBps: 500 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 1500,
      dealerAmountFen: 1000,
      beauticianAmountFen: 0,
      beauticianRateBps: 0,
      storeAmountFen: 7500,
    });
  });

  it('payeeType=STORE 无经销商归属：dealer=0，品牌按规则，美容师按规则，门店得余款', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: {
          attributionStoreId: 'store1',
          storeExternalId: null,
          dealerExternalId: null,
          beauticianExternalId: 301,
        },
        payeeType: 'STORE',
        now: NOW,
      },
      [rule({ id: 'r', brandRateBps: 1500, dealerRateBps: 1000, beauticianRateBps: 500 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 1500,
      dealerAmountFen: 0,
      beauticianAmountFen: 500,
      storeAmountFen: 8000,
    });
  });

  it('30/20/50 规则下 payeeType=BRAND（回落品牌收款）：dealer+store+beautician > 5000 → CAP_EXCEEDED', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'BRAND',
        now: NOW,
      },
      [
        rule({
          id: 'r',
          brandRateBps: 3000,
          dealerRateBps: 2000,
          storeRateBps: 3000,
          beauticianRateBps: 500,
        }),
      ],
      5000,
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({
      code: 'CAP_EXCEEDED',
      details: { dealerRateBps: 2000, storeRateBps: 3000, beauticianRateBps: 500, capBps: 5000 },
    });
  });

  it('payeeType=BRAND 时 brandRateBps 不参与且不报错（品牌 = 余款）', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        payeeType: 'BRAND',
        now: NOW,
      },
      [rule({ id: 'r', brandRateBps: 3000, dealerRateBps: 2000 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'BRAND',
      dealerAmountFen: 2000,
      storeAmountFen: 0,
      brandAmountFen: 8000,
    });
  });

  it('直营同主体店（payeeType=BRAND, storeIsDirectOperated=true）：STORE 份额归品牌，经销商/美容师照分', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: {
          ...attribution,
          beauticianExternalId: 301,
          storeIsDirectOperated: true,
        },
        payeeType: 'BRAND',
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 2000, storeRateBps: 5000, beauticianRateBps: 1000 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'BRAND',
      dealerAmountFen: 2000,
      storeAmountFen: 0,
      storeRateBps: 0,
      beauticianAmountFen: 1000,
      beauticianRateBps: 1000,
      brandAmountFen: 7000,
    });
  });

  it('到店券单 payeeType=STORE：原样只结门店，brand=dealer=beautician=0，不套比例规则', () => {
    const res = calculateProfitSharing(
      {
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        attribution: { ...attribution, beauticianExternalId: 301 },
        storeSettlementAmountFen: 5000,
        payeeType: 'STORE',
        now: NOW,
      },
      [rule({ id: 'r', brandRateBps: 3000, dealerRateBps: 2000, beauticianRateBps: 1000 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 5000,
      payeeType: 'STORE',
      dealerAmountFen: 0,
      storeAmountFen: 5000,
      beauticianAmountFen: 0,
      brandAmountFen: 0,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      storeCoupon: true,
      rule: null,
    });
  });

  it('无规则：全 0，品牌得全部，rule snapshot 为 null', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        now: NOW,
      },
      [],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      dealerAmountFen: 0,
      storeAmountFen: 0,
      beauticianAmountFen: 0,
      brandAmountFen: 10000,
    });
    expect(res.result!.ruleSnapshot.rule).toBeNull();
  });
});

describe('规则「资金进入主体」payeeType 与算账口径', () => {
  it('规则声明 STORE 且实际 STORE：门店得余款，storeRateBps 忽略（即使存量非 0）', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({
          id: 'r-store',
          payeeType: 'STORE',
          brandRateBps: 1500,
          dealerRateBps: 2000,
          beauticianRateBps: 500,
          storeRateBps: 4000,
        }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 1500,
      dealerAmountFen: 2000,
      beauticianAmountFen: 500,
      storeAmountFen: 6000,
      storeRateBps: 0,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      payeeType: 'STORE',
      declaredPayeeType: 'STORE',
      rule: { id: 'r-store', payeeType: 'STORE' },
    });
  });

  it('规则声明 STORE 但实际回落 BRAND：品牌得余款、storeRateBps 归 0，快照留声明/实际差异', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'BRAND',
        now: NOW,
      },
      [
        rule({
          id: 'r-store-fallback',
          payeeType: 'STORE',
          brandRateBps: 1500,
          dealerRateBps: 2000,
          beauticianRateBps: 500,
          storeRateBps: 3000,
        }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'BRAND',
      dealerRateBps: 2000,
      dealerAmountFen: 2000,
      storeRateBps: 0,
      storeAmountFen: 0,
      beauticianRateBps: 500,
      beauticianAmountFen: 500,
      brandAmountFen: 7500,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      payeeType: 'BRAND',
      declaredPayeeType: 'STORE',
      rule: { id: 'r-store-fallback', payeeType: 'STORE' },
    });
  });

  it('存量 BRAND 20/10/0/30（品牌列非 0）：实际 BRAND 忽略品牌列，其余三方合计 30% 合法', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'BRAND',
        now: NOW,
      },
      [
        rule({
          id: 'r-legacy',
          payeeType: 'BRAND',
          dealerRateBps: 2000,
          storeRateBps: 1000,
          beauticianRateBps: 0,
          brandRateBps: 3000,
        }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'BRAND',
      dealerAmountFen: 2000,
      storeAmountFen: 1000,
      beauticianAmountFen: 0,
      brandAmountFen: 7000,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      payeeType: 'BRAND',
      declaredPayeeType: 'BRAND',
      rule: { id: 'r-legacy', payeeType: 'BRAND', brandRateBps: 3000 },
    });
  });

  it('规则声明 BRAND 但实际 STORE（历史支付口径）：门店得余款，品牌列归 0 不参与', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({
          id: 'r-brand-actual-store',
          payeeType: 'BRAND',
          dealerRateBps: 2000,
          brandRateBps: 3000,
        }),
      ],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      payeeType: 'STORE',
      brandAmountFen: 0,
      dealerAmountFen: 2000,
      storeAmountFen: 8000,
      storeRateBps: 0,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      payeeType: 'STORE',
      declaredPayeeType: 'BRAND',
    });
  });

  it('规则声明 STORE 非余款方超 cap：STORE 实际口径下 CAP_EXCEEDED', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301 },
        payeeType: 'STORE',
        now: NOW,
      },
      [
        rule({
          id: 'r-bad-store',
          payeeType: 'STORE',
          brandRateBps: 3000,
          dealerRateBps: 1500,
          beauticianRateBps: 1000,
        }),
      ],
      5000,
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatchObject({ code: 'CAP_EXCEEDED' });
  });

  it('到店券单：不套规则、仅结门店，快照 declaredPayeeType=null', () => {
    const res = calculateProfitSharing(
      {
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        attribution,
        storeSettlementAmountFen: 5000,
        payeeType: 'STORE',
        now: NOW,
      },
      [rule({ id: 'r', payeeType: 'STORE', brandRateBps: 1000 })],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({ storeAmountFen: 5000, brandAmountFen: 0 });
    expect(res.result!.ruleSnapshot).toMatchObject({
      storeCoupon: true,
      payeeType: 'STORE',
      declaredPayeeType: null,
      rule: null,
    });
  });
});

describe('pickEffectiveRule（支付路由与算账共用命中逻辑）', () => {
  it('按 PRODUCT > CATEGORY > DEFAULT 且仅当前时间生效规则命中', () => {
    const rules = [
      rule({ id: 'default', payeeType: 'BRAND' }),
      rule({
        id: 'cat',
        scope: 'CATEGORY',
        category: '精华',
        payeeType: 'STORE',
        effectiveFrom: new Date('2026-12-01T00:00:00Z'),
        effectiveTo: new Date('2026-12-31T00:00:00Z'),
      }),
      rule({
        id: 'prod',
        scope: 'PRODUCT',
        productId: 'p1',
        payeeType: 'BRAND',
        effectiveFrom: new Date('2027-01-01T00:00:00Z'),
      }),
    ];
    expect(pickEffectiveRule(rules, 'p1', '精华', NOW)?.id).toBe('cat');
    expect(pickEffectiveRule(rules, 'p2', '精华', NOW)?.id).toBe('cat');
    expect(pickEffectiveRule(rules, 'p2', '面霜', NOW)?.id).toBe('default');
    expect(pickEffectiveRule(rules, 'p1', '精华', new Date('2027-01-02T00:00:00Z'))?.id).toBe(
      'prod',
    );
    expect(pickEffectiveRule([], 'p1', '精华', NOW)).toBeNull();
  });
});

describe('CATEGORY 规则按 categoryId 命中与历史文本兜底', () => {
  it('商品与规则有 categoryId 时精确按 id 命中，并写入快照 categoryId/categoryName/category', () => {
    const rules = [
      rule({ id: 'default', payeeType: 'BRAND' }),
      rule({
        id: 'cat',
        scope: 'CATEGORY',
        categoryId: 'pc_1',
        categoryName: '精华',
        category: '精华',
        dealerRateBps: 200,
        storeRateBps: 300,
      }),
    ];
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        productId: 'p1',
        productCategoryId: 'pc_1',
        productCategory: '精华',
        now: NOW,
      },
      rules,
      5000,
    );
    expect(res.result).toMatchObject({ dealerRateBps: 200, storeRateBps: 300 });
    expect(res.result!.ruleSnapshot.rule).toMatchObject({
      id: 'cat',
      scope: 'CATEGORY',
      categoryId: 'pc_1',
      categoryName: '精华',
      category: '精华',
    });
  });

  it('已绑定 categoryId 的规则不会因同名文本串命中其他分类 id', () => {
    const rules = [
      rule({ id: 'default', payeeType: 'BRAND' }),
      rule({
        id: 'cat-bound',
        scope: 'CATEGORY',
        categoryId: 'pc_1',
        category: '精华',
        dealerRateBps: 200,
      }),
    ];
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        productId: 'p1',
        productCategoryId: 'pc_2',
        productCategory: '精华',
        now: NOW,
      },
      rules,
      5000,
    );
    expect(res.result!.ruleSnapshot.rule?.id).toBe('default');
  });

  it('历史未迁移规则（categoryId 为空）按文本兜底命中；商品无 categoryId 时也走文本', () => {
    const rules = [
      rule({ id: 'default', payeeType: 'BRAND' }),
      rule({
        id: 'legacy-cat',
        scope: 'CATEGORY',
        category: '精华',
        dealerRateBps: 250,
      }),
    ];
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        productId: 'p1',
        productCategoryId: 'pc_9',
        productCategory: '精华',
        now: NOW,
      },
      rules,
      5000,
    );
    expect(res.result!.ruleSnapshot.rule?.id).toBe('legacy-cat');
    expect(res.result!.ruleSnapshot.rule).toMatchObject({
      categoryId: null,
      categoryName: '精华',
      category: '精华',
    });
  });

  it('pickEffectiveRule 第 5 参 categoryId 精确命中，缺省兼容旧文本调用', () => {
    const rules = [
      rule({ id: 'default', payeeType: 'BRAND' }),
      rule({
        id: 'cat-bound',
        scope: 'CATEGORY',
        categoryId: 'pc_1',
        category: '精华',
        payeeType: 'STORE',
      }),
      rule({
        id: 'cat-legacy',
        scope: 'CATEGORY',
        category: '面霜',
        payeeType: 'STORE',
      }),
    ];
    expect(pickEffectiveRule(rules, 'p1', '精华', NOW, 'pc_1')?.id).toBe('cat-bound');
    expect(pickEffectiveRule(rules, 'p1', '精华', NOW, 'pc_other')?.id).toBe('default');
    expect(pickEffectiveRule(rules, 'p1', '面霜', NOW, 'pc_other')?.id).toBe('cat-legacy');
    expect(pickEffectiveRule(rules, 'p1', '精华', NOW)?.id).toBe('default');
    expect(pickEffectiveRule(rules, 'p1', '面霜', NOW)?.id).toBe('cat-legacy');
  });
});

describe('calculateProfitSharing 分账手续费（feeRateBps）', () => {
  const fullAttribution = { ...attribution, beauticianExternalId: 301 };

  it('BRAND 收款：先扣手续费（60 bps）再按可分配基数算各方份额，恒等式成立', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: fullAttribution,
        payeeType: 'BRAND',
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1000, storeRateBps: 500, beauticianRateBps: 200 })],
    );

    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 10000,
      feeRateBps: 60,
      feeAmountFen: 60,
      distributableBaseFen: 9940,
      dealerAmountFen: 994,
      storeAmountFen: 497,
      beauticianAmountFen: 198,
      brandAmountFen: 8251,
    });
    const r = res.result!;
    expect(
      r.feeAmountFen +
        r.dealerAmountFen +
        r.storeAmountFen +
        r.beauticianAmountFen +
        r.brandAmountFen,
    ).toBe(r.calcBaseFen);
    expect(r.ruleSnapshot).toMatchObject({
      feeRateBps: 60,
      feeAmountFen: 60,
      distributableBaseFen: 9940,
      storeCoupon: false,
    });
  });

  it('STORE 收款：手续费同样先扣，品牌/经销商/美容师按可分配基数 floor，门店得余款', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: fullAttribution,
        payeeType: 'STORE',
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', brandRateBps: 1500, dealerRateBps: 1000, beauticianRateBps: 500 })],
    );

    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 10000,
      feeRateBps: 60,
      feeAmountFen: 60,
      distributableBaseFen: 9940,
      brandAmountFen: 1491,
      dealerAmountFen: 994,
      beauticianAmountFen: 497,
      storeAmountFen: 6958,
    });
    const r = res.result!;
    expect(
      r.feeAmountFen +
        r.brandAmountFen +
        r.dealerAmountFen +
        r.beauticianAmountFen +
        r.storeAmountFen,
    ).toBe(r.calcBaseFen);
    expect(r.ruleSnapshot).toMatchObject({
      feeRateBps: 60,
      feeAmountFen: 60,
      distributableBaseFen: 9940,
    });
  });

  it('STORE_COUPON 到店券单同样扣费：手续费基于结算金额，门店应结 = 结算金额 - 手续费', () => {
    const res = calculateProfitSharing(
      {
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        storeSettlementAmountFen: 5000,
        attribution: fullAttribution,
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1000, storeRateBps: 500 })],
    );

    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 5000,
      feeRateBps: 60,
      feeAmountFen: 30,
      distributableBaseFen: 4970,
      storeAmountFen: 4970,
      dealerAmountFen: 0,
      beauticianAmountFen: 0,
      brandAmountFen: 0,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      storeCoupon: true,
      feeRateBps: 60,
      feeAmountFen: 30,
      distributableBaseFen: 4970,
    });
  });

  it('传 storeSettlementAmountFen（非 STORE_COUPON source）也按到店券口径扣费', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        storeSettlementAmountFen: 5000,
        attribution,
        feeRateBps: 60,
        now: NOW,
      },
      [],
    );
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({
      calcBaseFen: 5000,
      feeAmountFen: 30,
      distributableBaseFen: 4970,
      storeAmountFen: 4970,
    });
  });

  it('feeRateBps 缺省/0 时与旧行为完全一致（fee=0，可分配=算账基数）', () => {
    const legacy = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: fullAttribution,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1000, storeRateBps: 500, beauticianRateBps: 200 })],
    );
    const zeroFee = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: fullAttribution,
        feeRateBps: 0,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1000, storeRateBps: 500, beauticianRateBps: 200 })],
    );
    expect(legacy.result).toMatchObject({
      feeRateBps: 0,
      feeAmountFen: 0,
      distributableBaseFen: 10000,
      dealerAmountFen: 1000,
      storeAmountFen: 500,
      beauticianAmountFen: 200,
      brandAmountFen: 8300,
    });
    expect(legacy.result).toMatchObject(zeroFee.result!);
    expect(legacy.result!.ruleSnapshot).toMatchObject({
      feeRateBps: 0,
      feeAmountFen: 0,
      distributableBaseFen: 10000,
    });
  });

  it('取整：手续费四舍五入 + 各方在可分配基数上向下取整', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 999,
        attribution,
        payeeType: 'BRAND',
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1250 })],
      5000,
    );
    expect(res.ok).toBe(true);
    // round(999 * 60 / 10000) = round(5.994) = 6
    expect(res.result).toMatchObject({
      calcBaseFen: 999,
      feeAmountFen: 6,
      distributableBaseFen: 993,
      dealerAmountFen: 124, // floor(993 * 1250 / 10000) = floor(124.125)
      brandAmountFen: 869,
    });
    const r = res.result!;
    expect(r.feeAmountFen + r.dealerAmountFen + r.brandAmountFen).toBe(r.calcBaseFen);
  });

  it('小额单 ¥1.00（100 分）+ 60 bps：手续费进位为 1 分，可分配 99 分，BRAND 余款兜底', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 100,
        attribution: fullAttribution,
        payeeType: 'BRAND',
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 2000, storeRateBps: 4500, beauticianRateBps: 500 })],
      10000,
    );
    expect(res.ok).toBe(true);
    // round(100 * 60 / 10000) = round(0.6) = 1；可分配 = 99
    expect(res.result).toMatchObject({
      calcBaseFen: 100,
      feeRateBps: 60,
      feeAmountFen: 1,
      distributableBaseFen: 99,
      dealerAmountFen: 19, // floor(99 * 2000 / 10000) = 19.8
      storeAmountFen: 44, // floor(99 * 4500 / 10000) = 44.55
      beauticianAmountFen: 4, // floor(99 * 500 / 10000) = 4.95
      brandAmountFen: 32, // 余款兜底：99 - 19 - 44 - 4
    });
    const r = res.result!;
    expect(
      r.feeAmountFen +
        r.dealerAmountFen +
        r.storeAmountFen +
        r.beauticianAmountFen +
        r.brandAmountFen,
    ).toBe(r.calcBaseFen);
  });

  it('手续费四舍五入边界：0.5 分进位、0.4/0.44 分舍去', () => {
    const half = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 250,
        attribution,
        payeeType: 'BRAND',
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1000 })],
    );
    // 250 * 60 / 10000 = 1.5 → 2
    expect(half.ok).toBe(true);
    expect(half.result).toMatchObject({
      calcBaseFen: 250,
      feeAmountFen: 2,
      distributableBaseFen: 248,
    });

    const belowHalf = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 240,
        attribution,
        payeeType: 'BRAND',
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 1000 })],
    );
    // 240 * 60 / 10000 = 1.44 → 1
    expect(belowHalf.ok).toBe(true);
    expect(belowHalf.result).toMatchObject({
      calcBaseFen: 240,
      feeAmountFen: 1,
      distributableBaseFen: 239,
    });

    const zeroPointFour = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 100,
        attribution,
        payeeType: 'BRAND',
        feeRateBps: 40,
        now: NOW,
      },
      [],
    );
    // 100 * 40 / 10000 = 0.4 → 0
    expect(zeroPointFour.ok).toBe(true);
    expect(zeroPointFour.result).toMatchObject({
      calcBaseFen: 100,
      feeAmountFen: 0,
      distributableBaseFen: 100,
    });
  });

  it('到店券分支同样四舍五入：应结 250 分 + 60 bps → 手续费 2 分，门店 248 分', () => {
    const res = calculateProfitSharing(
      {
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        storeSettlementAmountFen: 250,
        attribution: fullAttribution,
        feeRateBps: 60,
        now: NOW,
      },
      [],
    );
    expect(res.ok).toBe(true);
    // round(250 * 60 / 10000) = round(1.5) = 2
    expect(res.result).toMatchObject({
      calcBaseFen: 250,
      feeAmountFen: 2,
      distributableBaseFen: 248,
      storeAmountFen: 248,
    });
    expect(res.result!.ruleSnapshot).toMatchObject({
      storeCoupon: true,
      feeRateBps: 60,
      feeAmountFen: 2,
      distributableBaseFen: 248,
    });
  });

  it('cap 边界：50% 顶格按可分配基数校验并通过，fee 不占 cap 额度但扣减基数额度', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: { ...attribution, beauticianExternalId: 301, storeIsDirectOperated: true },
        payeeType: 'BRAND',
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 5000 })],
      5000,
    );
    expect(res.ok).toBe(true);
    // capAmount = floor(9940 * 5000 / 10000) = 4970；dealer = floor(9940 * 0.5) = 4970
    expect(res.result).toMatchObject({
      feeAmountFen: 60,
      distributableBaseFen: 9940,
      dealerAmountFen: 4970,
      brandAmountFen: 4970,
    });
  });

  it('cap 校验不变：扣费后规则比例合计仍按 capBps 校验（validateRuleRates 拒绝）', () => {
    const res = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution: fullAttribution,
        payeeType: 'BRAND',
        feeRateBps: 60,
        now: NOW,
      },
      [rule({ id: 'r', dealerRateBps: 3000, storeRateBps: 2000, beauticianRateBps: 1000 })],
      5000,
    );
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('CAP_EXCEEDED');
  });

  it('非法 feeRateBps（负数/非数字/超上限）分别回退 0 / 截断 10000', () => {
    const negative = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        feeRateBps: -100,
        now: NOW,
      },
      [],
    );
    expect(negative.result).toMatchObject({ feeRateBps: 0, feeAmountFen: 0 });

    const over = calculateProfitSharing(
      {
        source: 'MINIAPP',
        totalAmountFen: 10000,
        attribution,
        feeRateBps: 20000,
        now: NOW,
      },
      [],
    );
    expect(over.result).toMatchObject({
      feeRateBps: 10000,
      feeAmountFen: 10000,
      distributableBaseFen: 0,
      brandAmountFen: 0,
    });
  });
});
