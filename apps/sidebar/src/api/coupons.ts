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
): Promise<IssueCouponResult> {
  return apiPost<IssueCouponResult>('/sidebar/coupons/issue', token, {
    templateId,
    externalUserId,
  });
}
