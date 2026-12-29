/**
 * 新人礼独立单元 API：
 * - GET /mall/welcome-gifts/active：未登录可公开预览，登录态同步返回资格状态、已领券清单与绑定门店
 * - POST /mall/welcome-gifts/:packId/claim：一键领取礼包内全部可用子券
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export type WelcomeGiftClaimStatus = 'ELIGIBLE' | 'CLAIMED' | 'INELIGIBLE' | 'PHONE_REQUIRED'

export interface WelcomeGiftTemplateSummary {
  id: string
  name: string
  kind: 'REDEEM' | 'STORE_VISIT' | 'MALL_DISCOUNT'
  discountFen: number
  minOrderFen: number
  displayPriceFen: number
  applyScopeType: 'ALL' | 'CATEGORY' | 'PRODUCT'
  applyScopeSummary: string | null
  firstProductSlug: string | null
  validityType: 'RELATIVE_DAYS' | 'FIXED_RANGE'
  validDays: number
  validStartAt: string | null
  validEndAt: string | null
  productName: string | null
  coverImage: string | null
  serviceItemId: string | null
}

export interface WelcomeGiftPackItemView {
  id: string
  couponTemplateId: string
  quantity: number
  sort: number
  available: boolean
  template: WelcomeGiftTemplateSummary
}

export interface WelcomeGiftPackView {
  id: string
  name: string
  title: string
  subtitle: string | null
  coverImage: string | null
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED'
  eligibilityMode: 'ONCE_EVER' | 'NO_PAID_ORDER' | 'REGISTERED_WITHIN_DAYS'
  eligibilityDays: number | null
  requirePhone: boolean
  showHomePopup: boolean
  showHomeEntry: boolean
  startAt: string | null
  endAt: string | null
  items: WelcomeGiftPackItemView[]
}

export interface WelcomeGiftClaimedCoupon {
  id: string
  token: string
  templateId: string
  kind: 'REDEEM' | 'STORE_VISIT' | 'MALL_DISCOUNT'
  couponName: string
  status: 'ISSUED' | 'REDEEMED' | 'EXPIRED'
  expireAt: string
  validStartAt: string | null
  discountFen: number
  minOrderFen: number
  displayPriceFen: number
  applyScopeType: 'ALL' | 'CATEGORY' | 'PRODUCT'
  applyScopeSummary: string | null
  firstProductSlug: string | null
  productName: string | null
  coverImage: string | null
  serviceItemId: string | null
  storeVisitOrderId: string | null
}

export interface WelcomeGiftSkippedItem {
  couponTemplateId: string
  templateName: string
  reason: string
}

export interface WelcomeGiftActiveResult {
  pack: WelcomeGiftPackView | null
  claimStatus: WelcomeGiftClaimStatus | null
  claim: {
    id: string
    claimedAt: string
    source: string
    coupons: WelcomeGiftClaimedCoupon[]
    skipped: WelcomeGiftSkippedItem[]
  } | null
  boundStoreId: string | null
}

export interface WelcomeGiftClaimResult {
  claimId: string
  packId: string
  coupons: WelcomeGiftClaimedCoupon[]
  skipped: WelcomeGiftSkippedItem[]
}

export const welcomeGiftApi = {
  getActive: (packId?: string, options?: { showLoading?: boolean }) =>
    http.get<WelcomeGiftActiveResult>(
      API_ENDPOINTS.mallWelcomeGiftActive,
      packId ? { packId } : undefined,
      { showLoading: options?.showLoading ?? false },
    ),

  claim: (packId: string, source = 'DIRECT') =>
    http.post<WelcomeGiftClaimResult>(API_ENDPOINTS.mallWelcomeGiftClaim(packId), { source }),
}
