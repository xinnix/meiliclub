import {
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  type ProfitSharingPayeeType,
  type ProfitSharingRuleScope,
} from '@meiliclub/shared';

/**
 * 分账算账纯函数（只记账不真动账）。
 *
 * 口径（2026-12-24 方案 A：一条规则覆盖各级比例 + 美容师分账）：
 *   - 算账基数：普通单 = Order.totalAmountFen；到店券单 = StoreSettlementRecord.amountFen
 *   - 到店券单只结门店（dealer=brand=beautician=0），不套比例规则；不管 payeeType
 *   - 规则优先级：PRODUCT > CATEGORY > DEFAULT，按记账时刻判断生效期；一次命中唯一规则，直接读四列比例
 *   - 某级不分 = 该列 0；某维度无规则 = 全 0，余款归收款方
 *   - 归属门禁：无经销商/无独立门店/无美容师归属时对应份额按 0（不阻塞记账）；直营同主体店 STORE 份额归品牌
 *   - payeeType=BRAND（品牌收款，默认）：dealer/store/beautician 各自 floor(base × rate / 10000)，
 *     brand = base - dealer - store - beautician；brandRateBps 不参与（忽略）；
 *     上限 dealerRate + storeRate + beauticianRate ≤ capBps
 *   - payeeType=STORE（门店独立收款）：brand/dealer/beautician 各自 floor(base × rate / 10000)，
 *     store = base - brand - dealer - beautician；storeRateBps 不参与（忽略）；
 *     上限 brandRate + dealerRate + beauticianRate ≤ capBps
 *   - 接收方金额一律向下取整（floor），防止 50% 顶格进位触发微信 RULE_LIMIT
 */

export interface ProfitSharingRuleLike {
  id: string;
  scope: ProfitSharingRuleScope | string;
  category: string | null;
  productId: string | null;
  dealerRateBps: number;
  storeRateBps: number;
  beauticianRateBps: number;
  brandRateBps: number;
  enabled: boolean;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
}

export interface ProfitSharingAttributionInput {
  attributionStoreId: string | null;
  storeExternalId: number | null;
  dealerExternalId: number | null;
  /** 成交时专属美容师 user_expert.id 快照（null = 无归属，该级按 0） */
  beauticianExternalId?: number | null;
  /** 归属门店是否品牌同主体直营店（true 时不给 STORE 份额，品牌得余款；美容师份额保留） */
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
  category: string | null;
  productId: string | null;
  dealerRateBps: number;
  storeRateBps: number;
  beauticianRateBps: number;
  brandRateBps: number;
}

export interface ProfitSharingRuleSnapshot {
  unattributed: boolean;
  storeCoupon: boolean;
  payeeType: ProfitSharingPayeeType;
  capBps: number;
  /** 命中规则快照（新形状：一条规则含四列比例；历史旧 snapshot 可能为 dealer/store/brand 分行形状） */
  rule: ProfitSharingRuleHit | null;
  computedAt: string;
}

export interface ProfitSharingCalcSuccess {
  calcBaseFen: number;
  payeeType: ProfitSharingPayeeType;
  dealerRateBps: number;
  dealerAmountFen: number;
  storeRateBps: number;
  storeAmountFen: number;
  beauticianRateBps: number;
  beauticianAmountFen: number;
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

/** 按维度优先级 PRODUCT > CATEGORY > DEFAULT 命中唯一规则（不再按受益方分行匹配） */
function pickRule(
  rules: ProfitSharingRuleLike[],
  productId: string | null,
  category: string | null,
  now: Date,
): ProfitSharingRuleLike | null {
  const active = rules.filter((rule) => isRuleEffective(rule, now));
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
    category: rule.category ?? null,
    productId: rule.productId ?? null,
    dealerRateBps: rule.dealerRateBps ?? 0,
    storeRateBps: rule.storeRateBps ?? 0,
    beauticianRateBps: rule.beauticianRateBps ?? 0,
    brandRateBps: rule.brandRateBps ?? 0,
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
    beauticianExternalId: null,
  };
  const hasStore = attribution.attributionStoreId != null || attribution.storeExternalId != null;
  const hasDealer = attribution.dealerExternalId != null;
  const hasBeautician = attribution.beauticianExternalId != null;
  const hasIndependentStore = hasStore && attribution.storeIsDirectOperated !== true;
  const unattributed = !hasStore && !hasDealer && !hasBeautician;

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
        beauticianRateBps: 0,
        beauticianAmountFen: 0,
        brandAmountFen: 0,
        ruleSnapshot: {
          unattributed,
          storeCoupon: true,
          payeeType,
          capBps: cap,
          rule: null,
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

  const rule = pickRule(rules, input.productId ?? null, input.productCategory ?? null, now);
  const capAmountFen = floorRatio(baseFen, cap);

  if (payeeType === 'STORE') {
    // 门店独立收款：store 得余款；storeRateBps 不参与
    const brandRateBps = rule?.brandRateBps ?? 0;
    const dealerRateBps = hasDealer ? (rule?.dealerRateBps ?? 0) : 0;
    const beauticianRateBps = hasBeautician ? (rule?.beauticianRateBps ?? 0) : 0;
    const receiverRateSum = brandRateBps + dealerRateBps + beauticianRateBps;
    if (receiverRateSum > cap) {
      return {
        ok: false,
        error: {
          code: 'CAP_EXCEEDED',
          message: `门店收款单分账比例合计 ${receiverRateSum} bps（品牌 ${brandRateBps} + 经销商 ${dealerRateBps} + 美容师 ${beauticianRateBps}）超过上限 ${cap} bps`,
          details: {
            payeeType,
            brandRateBps,
            dealerRateBps,
            beauticianRateBps,
            capBps: cap,
            dealerAmountFen: floorRatio(baseFen, dealerRateBps),
            brandAmountFen: floorRatio(baseFen, brandRateBps),
            beauticianAmountFen: floorRatio(baseFen, beauticianRateBps),
            capAmountFen,
          },
        },
      };
    }

    const brandAmountFen = floorRatio(baseFen, brandRateBps);
    const dealerAmountFen = floorRatio(baseFen, dealerRateBps);
    const beauticianAmountFen = floorRatio(baseFen, beauticianRateBps);
    if (brandAmountFen + dealerAmountFen + beauticianAmountFen > capAmountFen) {
      return {
        ok: false,
        error: {
          code: 'CAP_EXCEEDED',
          message: `门店收款单分账金额合计 ${brandAmountFen + dealerAmountFen + beauticianAmountFen} 分超过上限 ${capAmountFen} 分`,
          details: {
            payeeType,
            brandRateBps,
            dealerRateBps,
            beauticianRateBps,
            capBps: cap,
            brandAmountFen,
            dealerAmountFen,
            beauticianAmountFen,
            capAmountFen,
          },
        },
      };
    }
    const storeAmountFen = baseFen - brandAmountFen - dealerAmountFen - beauticianAmountFen;

    return {
      ok: true,
      result: {
        calcBaseFen: baseFen,
        payeeType,
        dealerRateBps,
        dealerAmountFen,
        storeRateBps: 0,
        storeAmountFen,
        beauticianRateBps,
        beauticianAmountFen,
        brandAmountFen,
        ruleSnapshot: {
          unattributed,
          storeCoupon: false,
          payeeType,
          capBps: cap,
          rule: toHit(rule),
          computedAt: now.toISOString(),
        },
      },
    };
  }

  // payeeType === 'BRAND'：品牌收款回落，品牌得余款；brandRateBps 不参与
  const dealerRateBps = hasDealer ? (rule?.dealerRateBps ?? 0) : 0;
  const storeRateBps = hasIndependentStore ? (rule?.storeRateBps ?? 0) : 0;
  const beauticianRateBps = hasBeautician ? (rule?.beauticianRateBps ?? 0) : 0;
  const receiverRateSum = dealerRateBps + storeRateBps + beauticianRateBps;
  if (receiverRateSum > cap) {
    return {
      ok: false,
      error: {
        code: 'CAP_EXCEEDED',
        message: `同订单分账比例合计 ${receiverRateSum} bps 超过上限 ${cap} bps`,
        details: { dealerRateBps, storeRateBps, beauticianRateBps, capBps: cap },
      },
    };
  }

  const dealerAmountFen = floorRatio(baseFen, dealerRateBps);
  const storeAmountFen = floorRatio(baseFen, storeRateBps);
  const beauticianAmountFen = floorRatio(baseFen, beauticianRateBps);
  if (dealerAmountFen + storeAmountFen + beauticianAmountFen > capAmountFen) {
    return {
      ok: false,
      error: {
        code: 'CAP_EXCEEDED',
        message: `同订单分账金额合计 ${dealerAmountFen + storeAmountFen + beauticianAmountFen} 分超过上限 ${capAmountFen} 分`,
        details: {
          dealerRateBps,
          storeRateBps,
          beauticianRateBps,
          capBps: cap,
          dealerAmountFen,
          storeAmountFen,
          beauticianAmountFen,
          capAmountFen,
        },
      },
    };
  }
  const brandAmountFen = baseFen - dealerAmountFen - storeAmountFen - beauticianAmountFen;

  return {
    ok: true,
    result: {
      calcBaseFen: baseFen,
      payeeType,
      dealerRateBps,
      dealerAmountFen,
      storeRateBps,
      storeAmountFen,
      beauticianRateBps,
      beauticianAmountFen,
      brandAmountFen,
      ruleSnapshot: {
        unattributed,
        storeCoupon: false,
        payeeType,
        capBps: cap,
        rule: toHit(rule),
        computedAt: now.toISOString(),
      },
    },
  };
}
