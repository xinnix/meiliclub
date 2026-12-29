import type { CouponApplyScopeType, CouponKind, CouponValidityType } from '@meiliclub/shared';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CouponValidityTemplateLike {
  validityType?: CouponValidityType | string | null;
  validDays: number;
  validStartAt?: Date | string | null;
  validEndAt?: Date | string | null;
}

/**
 * 依据模板有效期配置计算券实例的固化过期时间：
 * - FIXED_RANGE：使用 validEndAt；
 * - RELATIVE_DAYS（默认）：从发放/领包时刻 now 起算 validDays 天。
 */
export function computeCouponExpireAt(template: CouponValidityTemplateLike, now: Date): Date {
  if (template.validityType === 'FIXED_RANGE' && template.validEndAt) {
    const end =
      template.validEndAt instanceof Date ? template.validEndAt : new Date(template.validEndAt);
    if (!Number.isNaN(end.getTime())) return end;
  }
  const days = Math.max(1, template.validDays || 30);
  return new Date(now.getTime() + days * DAY_MS);
}

export interface DiscountOrderLineLike {
  product: {
    id: string;
    name: string;
    priceFen: number;
    categoryId?: string | null;
    categoryRef?: { displayOnly?: boolean | null } | null;
  };
  quantity: number;
}

export interface DiscountCouponLike {
  id: string;
  status: string;
  expireAt: Date;
  template: {
    id: string;
    name: string;
    kind: CouponKind | string;
    applyScopeType?: CouponApplyScopeType | string | null;
    applyScopeIds?: unknown;
    minOrderFen?: number | null;
    discountFen?: number | null;
    validityType?: CouponValidityType | string | null;
    validStartAt?: Date | null;
    validEndAt?: Date | null;
  };
}

export interface MallDiscountEvaluation {
  usable: boolean;
  unusableReason: string | null;
  originalAmountFen: number;
  eligibleAmountFen: number;
  estimatedDiscountFen: number;
  finalAmountFen: number;
}

/** 解析 Json 里的字符串 id 列表（容错非数组/空项，去空白并去重） */
export function parseStringIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const trimmed = v.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/** 格式化元（整元不补小数，角分保留两位） */
export function formatYuanText(fen: number): string {
  const safe = Math.max(0, Math.trunc(fen));
  return safe % 100 === 0 ? `${safe / 100}` : (safe / 100).toFixed(2);
}

/**
 * 评估一张商城抵扣券（MALL_DISCOUNT）在指定商品明细下的可用性与抵扣金额。
 * - 下单预览（preview-coupons）与建单核销（OrderService.createMiniappOrder）同源消费，杜绝口径漂移；
 * - 门店仅展示商品（displayOnly）一律不计入适用商品总额；
 * - 当 discountFen >= eligibleAmountFen 时抵扣上限为 eligibleAmountFen，若全场覆盖则实付 0 元免兑。
 */
export function evaluateMallDiscountCoupon(params: {
  coupon: DiscountCouponLike;
  lines: DiscountOrderLineLike[];
  now?: Date;
}): MallDiscountEvaluation {
  const { coupon, lines } = params;
  const now = params.now ?? new Date();
  const template = coupon.template;
  const originalAmountFen = lines.reduce((sum, l) => sum + l.product.priceFen * l.quantity, 0);

  const reject = (reason: string): MallDiscountEvaluation => ({
    usable: false,
    unusableReason: reason,
    originalAmountFen,
    eligibleAmountFen: 0,
    estimatedDiscountFen: 0,
    finalAmountFen: originalAmountFen,
  });

  if (template.kind !== 'MALL_DISCOUNT') {
    return reject('仅商城抵扣券可在下单时抵扣');
  }
  if (coupon.status !== 'ISSUED') {
    return reject(coupon.status === 'REDEEMED' ? '该优惠券已使用' : '该优惠券已失效');
  }
  if (coupon.expireAt.getTime() <= now.getTime()) {
    return reject('该优惠券已过期');
  }
  if (
    template.validityType === 'FIXED_RANGE' &&
    template.validStartAt &&
    template.validStartAt.getTime() > now.getTime()
  ) {
    return reject('未到使用时间');
  }

  const scopeType = (template.applyScopeType ?? 'PRODUCT') as CouponApplyScopeType;
  const scopeIds = new Set(parseStringIdList(template.applyScopeIds));

  let eligibleAmountFen = 0;
  for (const line of lines) {
    // 排除门店仅展示商品
    if (line.product.categoryRef?.displayOnly === true) continue;
    const lineTotal = line.product.priceFen * line.quantity;
    if (scopeType === 'ALL') {
      eligibleAmountFen += lineTotal;
    } else if (scopeType === 'CATEGORY') {
      if (line.product.categoryId && scopeIds.has(line.product.categoryId)) {
        eligibleAmountFen += lineTotal;
      }
    } else if (scopeType === 'PRODUCT') {
      if (scopeIds.has(line.product.id)) {
        eligibleAmountFen += lineTotal;
      }
    }
  }

  if (eligibleAmountFen <= 0) {
    return reject('订单内无适用商品');
  }

  const minOrderFen = Math.max(0, template.minOrderFen ?? 0);
  if (eligibleAmountFen < minOrderFen) {
    return reject(`满 ¥${formatYuanText(minOrderFen)} 可用`);
  }

  const discountCap = Math.max(0, template.discountFen ?? 0);
  if (discountCap <= 0) {
    return reject('优惠券面额配置异常');
  }

  const estimatedDiscountFen = Math.min(discountCap, eligibleAmountFen);
  const finalAmountFen = Math.max(0, originalAmountFen - estimatedDiscountFen);

  return {
    usable: true,
    unusableReason: null,
    originalAmountFen,
    eligibleAmountFen,
    estimatedDiscountFen,
    finalAmountFen,
  };
}
