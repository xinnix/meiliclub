import {
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  type ProfitSharingBeneficiary,
  type ProfitSharingRuleScope,
} from '@meiliclub/shared';

/**
 * 三方分账算账纯函数（只记账不真动账）。
 *
 * 口径（plans/2026-12-16-第2步三方记账与对账单方案.md）：
 *   - 算账基数：普通单 = Order.totalAmountFen；到店券单 = StoreSettlementRecord.amountFen
 *   - 到店券单只结门店（dealer=0、brand=0），不套比例规则
 *   - 规则优先级：PRODUCT > CATEGORY > DEFAULT，按记账时刻判断生效期
 *   - 无归属（三归属字段全空）：仍记账，dealer/store=0，品牌得全部
 *   - 单侧归属：能算的一方按规则计算，另一方 0
 *   - 两受益方比例合计 > capBps：拒绝记账（ok=false，CAP_EXCEEDED）
 *   - brandAmountFen = calcBaseFen - dealerAmountFen - storeAmountFen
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
}

export interface ProfitSharingCalcInput {
  source: string;
  totalAmountFen: number;
  attribution: ProfitSharingAttributionInput;
  productId?: string | null;
  productCategory?: string | null;
  /** 到店券应结凭证金额（有 StoreSettlementRecord 时传入） */
  storeSettlementAmountFen?: number | null;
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
  capBps: number;
  dealer: ProfitSharingRuleHit | null;
  store: ProfitSharingRuleHit | null;
  computedAt: string;
}

export interface ProfitSharingCalcSuccess {
  calcBaseFen: number;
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

function ratioAmount(baseFen: number, rateBps: number): number {
  if (!rateBps) return 0;
  return Math.round((baseFen * rateBps) / 10000);
}

export function calculateProfitSharing(
  input: ProfitSharingCalcInput,
  rules: ProfitSharingRuleLike[],
  capBps?: number | null,
): ProfitSharingCalcResult {
  const now = input.now ?? new Date();
  const cap = normalizeCapBps(capBps);
  const attribution = input.attribution ?? {
    attributionStoreId: null,
    storeExternalId: null,
    dealerExternalId: null,
  };
  const hasStore = attribution.attributionStoreId != null || attribution.storeExternalId != null;
  const hasDealer = attribution.dealerExternalId != null;
  const unattributed = !hasStore && !hasDealer;

  const isStoreCoupon = input.source === 'STORE_COUPON' || input.storeSettlementAmountFen != null;

  if (isStoreCoupon) {
    const settlementAmount = Math.max(0, Math.trunc(input.storeSettlementAmountFen ?? 0));
    return {
      ok: true,
      result: {
        calcBaseFen: settlementAmount,
        dealerRateBps: 0,
        dealerAmountFen: 0,
        storeRateBps: 0,
        storeAmountFen: settlementAmount,
        brandAmountFen: 0,
        ruleSnapshot: {
          unattributed,
          storeCoupon: true,
          capBps: cap,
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

  const dealerRule = hasDealer
    ? pickRule(rules, 'DEALER', input.productId ?? null, input.productCategory ?? null, now)
    : null;
  const storeRule = hasStore
    ? pickRule(rules, 'STORE', input.productId ?? null, input.productCategory ?? null, now)
    : null;

  const dealerRateBps = dealerRule?.rateBps ?? 0;
  const storeRateBps = storeRule?.rateBps ?? 0;

  if (dealerRateBps + storeRateBps > cap) {
    return {
      ok: false,
      error: {
        code: 'CAP_EXCEEDED',
        message: `同订单分账比例合计 ${dealerRateBps + storeRateBps} bps 超过上限 ${cap} bps`,
        details: { dealerRateBps, storeRateBps, capBps: cap },
      },
    };
  }

  const dealerAmountFen = ratioAmount(baseFen, dealerRateBps);
  const storeAmountFen = ratioAmount(baseFen, storeRateBps);
  const brandAmountFen = baseFen - dealerAmountFen - storeAmountFen;

  return {
    ok: true,
    result: {
      calcBaseFen: baseFen,
      dealerRateBps,
      dealerAmountFen,
      storeRateBps,
      storeAmountFen,
      brandAmountFen,
      ruleSnapshot: {
        unattributed,
        storeCoupon: false,
        capBps: cap,
        dealer: toHit(dealerRule),
        store: toHit(storeRule),
        computedAt: now.toISOString(),
      },
    },
  };
}
