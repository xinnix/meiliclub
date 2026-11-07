import { apiGet, apiPost } from './http';
import type { ProductCard } from './products';

export interface CouponTemplateBrief {
  id: string;
  name: string;
  validDays: number;
  totalCount: number | null;
  issuedCount: number;
  remaining: number | null; // null = 不限
  product: { id: string; name: string; priceFen: number; coverImage: string | null };
}

export interface IssueCouponResult {
  couponId: string;
  tokenPrefix: string;
  card: ProductCard;
}

export function fetchCouponTemplates(token: string): Promise<CouponTemplateBrief[]> {
  return apiGet<CouponTemplateBrief[]>('/sidebar/coupon-templates', token);
}

export function issueCoupon(
  token: string,
  templateId: string,
  externalUserId: string,
  runId?: string,
): Promise<IssueCouponResult> {
  return apiPost<IssueCouponResult>('/sidebar/coupons/issue', token, {
    templateId,
    externalUserId,
    ...(runId ? { runId } : {}),
  });
}

/** 忽略营销建议（F13：MarketingRun SUGGESTED → DISMISSED） */
export function dismissMarketingRun(token: string, runId: string): Promise<{ ok: boolean }> {
  return apiPost<{ ok: boolean }>(`/sidebar/marketing/runs/${runId}/dismiss`, token, {});
}
