import { apiGet } from './http';
import type { ProductBrief } from './products';
import type { CouponTemplateBrief } from './coupons';

export interface RecommendationItem {
  product: ProductBrief;
  score: number;
  /** 推荐理由（后端规则引擎模板字符串，≤2 条） */
  reasons: string[];
}

export interface CouponRecommendation {
  template: CouponTemplateBrief;
  reason: string;
  /** 营销引擎建议（F13）：携带 MarketingRun id，发券回写 CONFIRMED / 忽略 DISMISSED */
  runId?: string;
  isAiSuggestion?: boolean;
}

export interface SidebarRecommendations {
  products: RecommendationItem[];
  coupons: CouponRecommendation[];
}

/** 画像驱动的产品/兑换卡推荐（后端纯规则引擎，零 LLM） */
export function fetchRecommendations(
  token: string,
  externalUserId: string,
): Promise<SidebarRecommendations> {
  return apiGet<SidebarRecommendations>(
    `/sidebar/recommendations?externalUserId=${encodeURIComponent(externalUserId)}`,
    token,
  );
}
