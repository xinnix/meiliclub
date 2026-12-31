import {
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  normalizeFeeRateBps,
  normalizeRuleRates,
  validateRuleRates,
  type ProfitSharingPayeeType,
  type ProfitSharingRuleScope,
} from '@meiliclub/shared';

/**
 * 分账算账纯函数（只记账不真动账）。
 *
 * 口径（2026-12-24 方案 A：一条规则覆盖各级比例 + 美容师分账）：
 *   - 算账基数：普通单 = Order.totalAmountFen；到店券单 = StoreSettlementRecord.amountFen
 *   - 到店券单只结门店（dealer=brand=beautician=0），不套比例规则；不管 payeeType
 *   - 规则优先级：PRODUCT > CATEGORY > DEFAULT，按记账时刻判断生效期；一次命中唯一规则；
 *     规则声明「资金进入主体」payeeType（BRAND / STORE），但实际余款方由订单实际收款方（ledger.payeeType，
 *     由支付快照 paySubMchid 反推）决定；规则声明写入 ruleSnapshot.declaredPayeeType 以便审计差异
 *   - 某级不分 = 该列 0；某维度无规则 = 全 0，余款归收款方
 *   - 归属门禁：无经销商/无独立门店/无美容师归属时对应份额按 0（不阻塞记账）；直营同主体店 STORE 份额归品牌
 *   - 规则声明的收款方那一列不参与校验与计算（恒为 0，得余款）；
 *     BRAND 实际收款：dealer/store/beautician 各自 floor(base × rate / 10000)，
 *     brand = base - dealer - store - beautician；brandRateBps 不参与；
 *     上限 validateRuleRates('BRAND'...) 即 dealerRate + storeRate + beauticianRate ≤ capBps
 *   - STORE 实际收款：brand/dealer/beautician 各自 floor(base × rate / 10000)，
 *     store = base - brand - dealer - beautician；storeRateBps 不参与；
 *     上限 validateRuleRates('STORE'...) 即 brandRate + dealerRate + beauticianRate ≤ capBps
 *   - 规则声明 STORE 但实际回落 BRAND（门店无独立商户号等）：按实际 BRAND 口径，storeRateBps 归 0
 *   - 接收方金额一律向下取整（floor），防止 50% 顶格进位触发微信 RULE_LIMIT
 *   - 手续费（feeRateBps，缺省 0）：feeAmountFen = round(算账基数 × feeRateBps / 10000)
 *     （四舍五入；小额单如 100 分 × 60bps → 1 分；fee 不超过算账基数），
 *     distributableBaseFen = 算账基数 - feeAmountFen；各方比例在可分配基数上计算（到店券单同样扣费，
 *     门店应结 = 应结金额 - 手续费）；cap 金额校验按可分配基数做；恒等式 fee + 各方 = 算账基数
 */

export interface ProfitSharingRuleLike {
  id: string;
  scope: ProfitSharingRuleScope | string;
  /** 新口径：CATEGORY 规则绑定分类 id；历史未迁移规则为 null，走 category 文本兜底 */
  categoryId?: string | null;
  /** 分类展示名（可选；缺省回落到 category 文本，用于 ruleSnapshot.categoryName） */
  categoryName?: string | null;
  category: string | null;
  productId: string | null;
  /** 规则声明的资金进入主体（收款主体）；旧测试/旧快照缺省按未声明处理（保持既有算账行为） */
  payeeType?: ProfitSharingPayeeType | string | null;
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
  productCategoryId?: string | null;
  productCategory?: string | null;
  /** 到店券应结凭证金额（有 StoreSettlementRecord 时传入） */
  storeSettlementAmountFen?: number | null;
  /** 收款方语义，缺省 BRAND（兼容旧调用/旧测试） */
  payeeType?: ProfitSharingPayeeType;
  /**
   * 手续费率（bps，整数 0–10000；缺省 0，兼容旧调用/旧测试）。
   * 手续费 = round(算账基数 × feeRateBps / 10000)（四舍五入），从可分配基数中扣除后再按规则比例分配。
   */
  feeRateBps?: number | null;
  now?: Date;
}

export interface ProfitSharingRuleHit {
  id: string;
  scope: ProfitSharingRuleScope | string;
  categoryId?: string | null;
  categoryName?: string | null;
  category: string | null;
  productId: string | null;
  /** 规则声明的收款主体（declaredPayeeType 同值快照；向后兼容旧 snapshot 可缺省） */
  payeeType?: ProfitSharingPayeeType | null;
  dealerRateBps: number;
  storeRateBps: number;
  beauticianRateBps: number;
  brandRateBps: number;
}

export interface ProfitSharingRuleSnapshot {
  unattributed: boolean;
  storeCoupon: boolean;
  /** 实际收款主体（由支付快照 paySubMchid 反推，决定谁得余款） */
  payeeType: ProfitSharingPayeeType;
  /**
   * 规则声明的收款主体（BRAND / STORE；未命中规则或旧规则未声明时为 null）。
   * 与 payeeType 不一致即表示「规则声明 → 实际支付回落」差异，用于审计。
   * 旧 snapshot 无此字段，读取方按可选处理。
   */
  declaredPayeeType?: ProfitSharingPayeeType | null;
  capBps: number;
  /** 手续费率快照（bps；旧 snapshot 无此字段，读取方按可选处理） */
  feeRateBps?: number;
  /** 手续费金额快照（分；旧 snapshot 无此字段，读取方按可选处理） */
  feeAmountFen?: number;
  /** 可分配基数快照（分 = calcBaseFen - feeAmountFen；旧 snapshot 无此字段） */
  distributableBaseFen?: number;
  /** 命中规则快照（新形状：一条规则含四列比例；历史旧 snapshot 可能为 dealer/store/brand 分行形状） */
  rule: ProfitSharingRuleHit | null;
  computedAt: string;
}

export interface ProfitSharingCalcSuccess {
  calcBaseFen: number;
  /** 手续费率（bps） */
  feeRateBps: number;
  /** 手续费（分） */
  feeAmountFen: number;
  /** 可分配基数（分 = calcBaseFen - feeAmountFen） */
  distributableBaseFen: number;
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

/** 归一化规则声明的收款主体：仅显式 STORE / BRAND 生效，其余（含缺省/非法）返回 null */
export function normalizeDeclaredPayeeType(
  raw: string | null | undefined,
): ProfitSharingPayeeType | null {
  const v = (raw || '').trim().toUpperCase();
  if (v === 'STORE') return 'STORE';
  if (v === 'BRAND') return 'BRAND';
  return null;
}

/**
 * 按维度优先级 PRODUCT > CATEGORY > DEFAULT 命中唯一规则（不再按受益方分行匹配）。
 * CATEGORY 命中：优先按 productCategoryId === rule.categoryId；
 * 历史未迁移规则（rule.categoryId == null && rule.category）保留文本兜底匹配。
 */
function pickRule(
  rules: ProfitSharingRuleLike[],
  productId: string | null,
  productCategoryId: string | null,
  productCategory: string | null,
  now: Date,
): ProfitSharingRuleLike | null {
  const active = rules.filter((rule) => isRuleEffective(rule, now));
  if (productId) {
    const productRule = active.find(
      (rule) => rule.scope === 'PRODUCT' && rule.productId === productId,
    );
    if (productRule) return productRule;
  }
  if (productCategoryId) {
    const categoryRule = active.find(
      (rule) => rule.scope === 'CATEGORY' && rule.categoryId === productCategoryId,
    );
    if (categoryRule) return categoryRule;
  }
  if (productCategory) {
    // 仅未绑定 categoryId 的历史规则走文本兜底；已绑定的规则只按 id 命中
    const legacyCategoryRule = active.find(
      (rule) =>
        rule.scope === 'CATEGORY' &&
        (rule.categoryId === null || rule.categoryId === undefined || rule.categoryId === '') &&
        rule.category === productCategory,
    );
    if (legacyCategoryRule) return legacyCategoryRule;
  }
  return active.find((rule) => rule.scope === 'DEFAULT') ?? null;
}

/**
 * 对外导出同一 pickRule：支付路由（mall prepay）按当前时间/商品/类目命中规则的声明收款主体。
 * categoryId 为可选末参，兼容旧调用（仅传文本时按历史规则文本兜底）。
 */
export function pickEffectiveRule(
  rules: ProfitSharingRuleLike[],
  productId: string | null,
  category: string | null,
  now: Date,
  categoryId: string | null = null,
): ProfitSharingRuleLike | null {
  return pickRule(rules, productId, categoryId, category, now);
}

/** 规则声明的收款主体对应比例列归零；未声明（旧数据/旧测试）时保持原四列，兼容旧行为 */
function resolveDeclaredRates(rule: ProfitSharingRuleLike | null): {
  declaredPayeeType: ProfitSharingPayeeType | null;
  dealerRateBps: number;
  storeRateBps: number;
  beauticianRateBps: number;
  brandRateBps: number;
} {
  if (!rule) {
    return {
      declaredPayeeType: null,
      dealerRateBps: 0,
      storeRateBps: 0,
      beauticianRateBps: 0,
      brandRateBps: 0,
    };
  }
  const declaredPayeeType = normalizeDeclaredPayeeType(rule.payeeType);
  if (!declaredPayeeType) {
    return {
      declaredPayeeType: null,
      dealerRateBps: rule.dealerRateBps ?? 0,
      storeRateBps: rule.storeRateBps ?? 0,
      beauticianRateBps: rule.beauticianRateBps ?? 0,
      brandRateBps: rule.brandRateBps ?? 0,
    };
  }
  const normalized = normalizeRuleRates(declaredPayeeType, {
    dealerRateBps: rule.dealerRateBps ?? 0,
    storeRateBps: rule.storeRateBps ?? 0,
    beauticianRateBps: rule.beauticianRateBps ?? 0,
    brandRateBps: rule.brandRateBps ?? 0,
  });
  return { declaredPayeeType, ...normalized };
}

function toHit(rule: ProfitSharingRuleLike | null): ProfitSharingRuleHit | null {
  if (!rule) return null;
  return {
    id: rule.id,
    scope: rule.scope,
    categoryId: rule.categoryId ?? null,
    categoryName: rule.categoryName ?? rule.category ?? null,
    category: rule.category ?? null,
    productId: rule.productId ?? null,
    payeeType: normalizeDeclaredPayeeType(rule.payeeType),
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

/** 手续费四舍五入（round）；rateBps=0 或 baseFen=0 时恒 0 */
function roundRatio(baseFen: number, rateBps: number): number {
  if (!rateBps || !baseFen) return 0;
  return Math.round((baseFen * rateBps) / 10000);
}

export function calculateProfitSharing(
  input: ProfitSharingCalcInput,
  rules: ProfitSharingRuleLike[],
  capBps?: number | null,
): ProfitSharingCalcResult {
  const now = input.now ?? new Date();
  const cap = normalizeCapBps(capBps);
  const feeRateBps = normalizeFeeRateBps(input.feeRateBps);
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
    // 到店券单同样扣手续费（四舍五入）：手续费基于应结金额计算，门店应结 = 应结金额 - 手续费
    const feeAmountFen = Math.min(settlementAmount, roundRatio(settlementAmount, feeRateBps));
    const distributableBaseFen = settlementAmount - feeAmountFen;
    return {
      ok: true,
      result: {
        calcBaseFen: settlementAmount,
        feeRateBps,
        feeAmountFen,
        distributableBaseFen,
        payeeType,
        dealerRateBps: 0,
        dealerAmountFen: 0,
        storeRateBps: 0,
        storeAmountFen: distributableBaseFen,
        beauticianRateBps: 0,
        beauticianAmountFen: 0,
        brandAmountFen: 0,
        ruleSnapshot: {
          unattributed,
          storeCoupon: true,
          payeeType,
          declaredPayeeType: null,
          capBps: cap,
          feeRateBps,
          feeAmountFen,
          distributableBaseFen,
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
  // 手续费按算账基数（毛利基数）四舍五入计算（不超过基数），扣除后得到可分配基数；各方比例在可分配基数上计算
  const feeAmountFen = Math.min(baseFen, roundRatio(baseFen, feeRateBps));
  const distributableBaseFen = baseFen - feeAmountFen;

  const rule = pickRule(
    rules,
    input.productId ?? null,
    input.productCategoryId ?? null,
    input.productCategory ?? null,
    now,
  );
  const capAmountFen = floorRatio(distributableBaseFen, cap);
  // 规则声明的收款主体那一列不参与计算（恒 0）；实际余款方仍由 payeeType（支付快照反推）决定
  const declared = resolveDeclaredRates(rule);
  const declaredPayeeType = declared.declaredPayeeType;

  if (payeeType === 'STORE') {
    // 门店独立收款（实际）：store 得余款；storeRateBps 不参与
    const brandRateBps = declared.brandRateBps;
    const dealerRateBps = hasDealer ? declared.dealerRateBps : 0;
    const beauticianRateBps = hasBeautician ? declared.beauticianRateBps : 0;
    const rateIssue = validateRuleRates(
      'STORE',
      { brandRateBps, dealerRateBps, beauticianRateBps, storeRateBps: 0 },
      cap,
    );
    if (rateIssue) {
      return {
        ok: false,
        error: {
          code: 'CAP_EXCEEDED',
          message: rateIssue.message,
          details: {
            payeeType,
            brandRateBps,
            dealerRateBps,
            beauticianRateBps,
            capBps: cap,
            feeRateBps,
            feeAmountFen,
            distributableBaseFen,
            dealerAmountFen: floorRatio(distributableBaseFen, dealerRateBps),
            brandAmountFen: floorRatio(distributableBaseFen, brandRateBps),
            beauticianAmountFen: floorRatio(distributableBaseFen, beauticianRateBps),
            capAmountFen,
          },
        },
      };
    }

    const brandAmountFen = floorRatio(distributableBaseFen, brandRateBps);
    const dealerAmountFen = floorRatio(distributableBaseFen, dealerRateBps);
    const beauticianAmountFen = floorRatio(distributableBaseFen, beauticianRateBps);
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
            feeRateBps,
            feeAmountFen,
            distributableBaseFen,
            brandAmountFen,
            dealerAmountFen,
            beauticianAmountFen,
            capAmountFen,
          },
        },
      };
    }
    const storeAmountFen =
      distributableBaseFen - brandAmountFen - dealerAmountFen - beauticianAmountFen;

    return {
      ok: true,
      result: {
        calcBaseFen: baseFen,
        feeRateBps,
        feeAmountFen,
        distributableBaseFen,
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
          declaredPayeeType,
          capBps: cap,
          feeRateBps,
          feeAmountFen,
          distributableBaseFen,
          rule: toHit(rule),
          computedAt: now.toISOString(),
        },
      },
    };
  }

  // payeeType === 'BRAND'（实际）：品牌得余款；brandRateBps 不参与；规则声明 STORE 回落时 storeRateBps 已归 0
  const dealerRateBps = hasDealer ? declared.dealerRateBps : 0;
  const storeRateBps = hasIndependentStore ? declared.storeRateBps : 0;
  const beauticianRateBps = hasBeautician ? declared.beauticianRateBps : 0;
  const rateIssue = validateRuleRates(
    'BRAND',
    { dealerRateBps, storeRateBps, beauticianRateBps, brandRateBps: 0 },
    cap,
  );
  if (rateIssue) {
    return {
      ok: false,
      error: {
        code: 'CAP_EXCEEDED',
        message: rateIssue.message,
        details: { dealerRateBps, storeRateBps, beauticianRateBps, capBps: cap },
      },
    };
  }

  const dealerAmountFen = floorRatio(distributableBaseFen, dealerRateBps);
  const storeAmountFen = floorRatio(distributableBaseFen, storeRateBps);
  const beauticianAmountFen = floorRatio(distributableBaseFen, beauticianRateBps);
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
          feeRateBps,
          feeAmountFen,
          distributableBaseFen,
          dealerAmountFen,
          storeAmountFen,
          beauticianAmountFen,
          capAmountFen,
        },
      },
    };
  }
  const brandAmountFen =
    distributableBaseFen - dealerAmountFen - storeAmountFen - beauticianAmountFen;

  return {
    ok: true,
    result: {
      calcBaseFen: baseFen,
      feeRateBps,
      feeAmountFen,
      distributableBaseFen,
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
        declaredPayeeType,
        capBps: cap,
        feeRateBps,
        feeAmountFen,
        distributableBaseFen,
        rule: toHit(rule),
        computedAt: now.toISOString(),
      },
    },
  };
}
