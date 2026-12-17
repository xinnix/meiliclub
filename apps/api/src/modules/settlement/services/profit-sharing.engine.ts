import {
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  type ProfitSharingBeneficiary,
  type ProfitSharingPayeeType,
  type ProfitSharingRuleScope,
} from '@meiliclub/shared';

/**
 * 三方分账算账纯函数（只记账不真动账）。
 *
 * 口径（plans/2026-12-16-第2步三方记账与对账单方案.md +
 * plans/2026-12-17-门店独立收款与三方分账改造方案.md §2.4）：
 *   - 算账基数：普通单 = Order.totalAmountFen；到店券单 = StoreSettlementRecord.amountFen
 *   - 到店券单只结门店（dealer=brand=0），不套比例规则；不管 payeeType
 *   - 规则优先级：PRODUCT > CATEGORY > DEFAULT，按记账时刻判断生效期
 *   - 无归属（三归属字段全空）：仍记账，dealer/store=0，品牌得全部
 *   - 单侧归属：能算的一方按规则计算，另一方 0；直营同主体店不给 STORE 份额
 *   - payeeType=STORE（门店独立收款）：receivers = BRAND + DEALER，均 floor；
 *     上限 brandRate + dealerRate ≤ capBps，storeAmount = base - brand - dealer
 *   - payeeType=BRAND（品牌收款回落，默认）：receivers = DEALER + STORE，均 floor；
 *     上限 dealerRate + storeRate ≤ capBps，brandAmount = base - dealer - store；
 *     BRAND 规则不参与且不报错
 *   - 接收方金额一律向下取整（floor），防止 50% 顶格进位触发微信 RULE_LIMIT
 */

export interface ProfitSharingRuleLike {
  id: string;
  beneficiary: ProfitSharingBeneficiary | string;
  scope: ProfitSharingRuleScope | string;
  category: string | null;
  productId: string | null;
  rateBps: number;
  enabled: boolean;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
}

export interface ProfitSharingAttributionInput {
  attributionStoreId: string | null;
  storeExternalId: number | null;
  dealerExternalId: number | null;
  /** 归属门店是否品牌同主体直营店（true 时不给 STORE 份额，品牌得余款） */
  storeIsDirectOperated?: boolean | null;
}

export interface ProfitSharingCalcInput {
  source: string;
  totalAmountFen: number;
  attribution: ProfitSharingAttributionInput;
  productId?: string | null;
  productCategory?: string | null;
  /** 到店券应结凭证金额（有 StoreSettlementRecord 时传入） */
  storeSettlementAmountFen?: number | null;
  /** 收款方语义，缺省 BRAND（兼容旧调用/旧测试） */
  payeeType?: ProfitSharingPayeeType;
  now?: Date;
}

export interface ProfitSharingRuleHit {
  id: string;
  scope: ProfitSharingRuleScope | string;
  rateBps: number;
  category: string | null;
  productId: string | null;
}

export interface ProfitSharingRuleSnapshot {
  unattributed: boolean;
  storeCoupon: boolean;
  payeeType: ProfitSharingPayeeType;
  capBps: number;
  brand: ProfitSharingRuleHit | null;
  dealer: ProfitSharingRuleHit | null;
  store: ProfitSharingRuleHit | null;
  computedAt: string;
}

export interface ProfitSharingCalcSuccess {
  calcBaseFen: number;
  payeeType: ProfitSharingPayeeType;
  dealerRateBps: number;
  dealerAmountFen: number;
  storeRateBps: number;
  storeAmountFen: number;
  brandAmountFen: number;
  ruleSnapshot: ProfitSharingRuleSnapshot;
}

export type ProfitSharingCalcErrorCode = 'CAP_EXCEEDED' | 'INVALID_BASE';

export interface ProfitSharingCalcResult {
  ok: boolean;
  result?: ProfitSharingCalcSuccess;
  error?: {
    code: ProfitSharingCalcErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

function normalizeCapBps(capBps: number | undefined | null): number {
  if (capBps == null || !Number.isFinite(capBps) || capBps < 0) {
    return PROFIT_SHARING_CAP_BPS_DEFAULT;
  }
  return Math.min(Math.floor(capBps), 10000);
}

function isRuleEffective(rule: ProfitSharingRuleLike, now: Date): boolean {
  if (!rule.enabled) return false;
  if (rule.effectiveFrom && rule.effectiveFrom.getTime() > now.getTime()) return false;
  if (rule.effectiveTo && rule.effectiveTo.getTime() < now.getTime()) return false;
  return true;
}

function pickRule(
  rules: ProfitSharingRuleLike[],
  beneficiary: ProfitSharingBeneficiary,
  productId: string | null,
  category: string | null,
  now: Date,
): ProfitSharingRuleLike | null {
  const active = rules.filter(
    (rule) => rule.beneficiary === beneficiary && isRuleEffective(rule, now),
  );
  if (productId) {
    const productRule = active.find(
      (rule) => rule.scope === 'PRODUCT' && rule.productId === productId,
    );
    if (productRule) return productRule;
  }
  if (category) {
    const categoryRule = active.find(
      (rule) => rule.scope === 'CATEGORY' && rule.category === category,
    );
    if (categoryRule) return categoryRule;
  }
  return active.find((rule) => rule.scope === 'DEFAULT') ?? null;
}

function toHit(rule: ProfitSharingRuleLike | null): ProfitSharingRuleHit | null {
  if (!rule) return null;
  return {
    id: rule.id,
    scope: rule.scope,
    rateBps: rule.rateBps,
    category: rule.category ?? null,
    productId: rule.productId ?? null,
  };
}

/** 比例金额一律向下取整（floor），防 50% 顶格进位 */
function floorRatio(baseFen: number, rateBps: number): number {
  if (!rateBps) return 0;
  return Math.floor((baseFen * rateBps) / 10000);
}

export function calculateProfitSharing(
  input: ProfitSharingCalcInput,
  rules: ProfitSharingRuleLike[],
  capBps?: number | null,
): ProfitSharingCalcResult {
  const now = input.now ?? new Date();
  const cap = normalizeCapBps(capBps);
  const payeeType: ProfitSharingPayeeType = input.payeeType === 'STORE' ? 'STORE' : 'BRAND';
  const attribution = input.attribution ?? {
    attributionStoreId: null,
    storeExternalId: null,
    dealerExternalId: null,
  };
  const hasStore = attribution.attributionStoreId != null || attribution.storeExternalId != null;
  const hasDealer = attribution.dealerExternalId != null;
  const hasIndependentStore = hasStore && attribution.storeIsDirectOperated !== true;
  const unattributed = !hasStore && !hasDealer;

  const isStoreCoupon = input.source === 'STORE_COUPON' || input.storeSettlementAmountFen != null;

  if (isStoreCoupon) {
    const settlementAmount = Math.max(0, Math.trunc(input.storeSettlementAmountFen ?? 0));
    return {
      ok: true,
      result: {
        calcBaseFen: settlementAmount,
        payeeType,
        dealerRateBps: 0,
        dealerAmountFen: 0,
        storeRateBps: 0,
        storeAmountFen: settlementAmount,
        brandAmountFen: 0,
        ruleSnapshot: {
          unattributed,
          storeCoupon: true,
          payeeType,
          capBps: cap,
          brand: null,
          dealer: null,
          store: null,
          computedAt: now.toISOString(),
        },
      },
    };
  }

  if (!Number.isFinite(input.totalAmountFen) || input.totalAmountFen < 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_BASE',
        message: `算账基数非法：${input.totalAmountFen}`,
      },
    };
  }
  const baseFen = Math.trunc(input.totalAmountFen);

  const brandRule =
    payeeType === 'STORE'
      ? pickRule(rules, 'BRAND', input.productId ?? null, input.productCategory ?? null, now)
      : null;
  const dealerRule = hasDealer
    ? pickRule(rules, 'DEALER', input.productId ?? null, input.productCategory ?? null, now)
    : null;
  const storeRule = hasIndependentStore
    ? pickRule(rules, 'STORE', input.productId ?? null, input.productCategory ?? null, now)
    : null;

  const brandRateBps = brandRule?.rateBps ?? 0;
  const dealerRateBps = dealerRule?.rateBps ?? 0;
  const storeRuleRateBps = storeRule?.rateBps ?? 0;
  const capAmountFen = floorRatio(baseFen, cap);

  if (payeeType === 'STORE') {
    const receiverRateSum = brandRateBps + dealerRateBps;
    if (receiverRateSum > cap) {
      return {
        ok: false,
        error: {
          code: 'CAP_EXCEEDED',
          message: `门店收款单分账比例合计 ${receiverRateSum} bps（品牌 ${brandRateBps} + 经销商 ${dealerRateBps}）超过上限 ${cap} bps`,
          details: {
            payeeType,
            brandRateBps,
            dealerRateBps,
            capBps: cap,
            dealerAmountFen: floorRatio(baseFen, dealerRateBps),
            brandAmountFen: floorRatio(baseFen, brandRateBps),
            capAmountFen,
          },
        },
      };
    }

    const brandAmountFen = floorRatio(baseFen, brandRateBps);
    const dealerAmountFen = floorRatio(baseFen, dealerRateBps);
    if (brandAmountFen + dealerAmountFen > capAmountFen) {
      return {
        ok: false,
        error: {
          code: 'CAP_EXCEEDED',
          message: `门店收款单分账金额合计 ${brandAmountFen + dealerAmountFen} 分超过上限 ${capAmountFen} 分`,
          details: {
            payeeType,
            brandRateBps,
            dealerRateBps,
            capBps: cap,
            brandAmountFen,
            dealerAmountFen,
            capAmountFen,
          },
        },
      };
    }
    const storeAmountFen = baseFen - brandAmountFen - dealerAmountFen;

    return {
      ok: true,
      result: {
        calcBaseFen: baseFen,
        payeeType,
        dealerRateBps,
        dealerAmountFen,
        storeRateBps: 0,
        storeAmountFen,
        brandAmountFen,
        ruleSnapshot: {
          unattributed,
          storeCoupon: false,
          payeeType,
          capBps: cap,
          brand: toHit(brandRule),
          dealer: toHit(dealerRule),
          store: toHit(storeRule),
          computedAt: now.toISOString(),
        },
      },
    };
  }

  // payeeType === 'BRAND'：品牌收款回落，品牌得余款
  const receiverRateSum = dealerRateBps + storeRuleRateBps;
  if (receiverRateSum > cap) {
    return {
      ok: false,
      error: {
        code: 'CAP_EXCEEDED',
        message: `同订单分账比例合计 ${receiverRateSum} bps 超过上限 ${cap} bps`,
        details: { dealerRateBps, storeRateBps: storeRuleRateBps, capBps: cap },
      },
    };
  }

  const dealerAmountFen = floorRatio(baseFen, dealerRateBps);
  const storeAmountFen = floorRatio(baseFen, storeRuleRateBps);
  if (dealerAmountFen + storeAmountFen > capAmountFen) {
    return {
      ok: false,
      error: {
        code: 'CAP_EXCEEDED',
        message: `同订单分账金额合计 ${dealerAmountFen + storeAmountFen} 分超过上限 ${capAmountFen} 分`,
        details: {
          dealerRateBps,
          storeRateBps: storeRuleRateBps,
          capBps: cap,
          dealerAmountFen,
          storeAmountFen,
          capAmountFen,
        },
      },
    };
  }
  const brandAmountFen = baseFen - dealerAmountFen - storeAmountFen;

  return {
    ok: true,
    result: {
      calcBaseFen: baseFen,
      payeeType,
      dealerRateBps,
      dealerAmountFen,
      storeRateBps: storeRuleRateBps,
      storeAmountFen,
      brandAmountFen,
      ruleSnapshot: {
        unattributed,
        storeCoupon: false,
        payeeType,
        capBps: cap,
        brand: null,
        dealer: toHit(dealerRule),
        store: toHit(storeRule),
        computedAt: now.toISOString(),
      },
    },
  };
}
