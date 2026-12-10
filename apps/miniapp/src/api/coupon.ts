/**
 * 券发放反馈 API（CouponGrant 待领取 → 用户确认领取）
 *
 * 契约见 coupongrant-c2-worker-spec.md（字段名与 C1 对齐，联调期不改名）：
 * - pendingGrants() → { grants: PendingGrant[] }（后端已过滤未过期未领取，按创建时间倒序）
 * - claimGrant(grantId) → 券摘要 + couponToken（REDEEM 卡「去使用」要带）
 * - displayedGrant(grantId) → 空成功（弹窗展示回执）
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

/** 券种类：REDEEM 兑换卡 / STORE_VISIT 到店券 */
export type GrantKind = 'REDEEM' | 'STORE_VISIT'

/** 待领取券条目 */
export interface PendingGrant {
  grantId: string
  kind: GrantKind
  templateName: string
  productName: string | null
  /** 面值展示价（分） */
  displayPriceFen: number
  coverImage?: string | null
  expireAt: string
}

/** 领取结果：券摘要 + couponToken（REDEEM 卡「去使用」跳 redeem 页要带） */
export interface ClaimGrantResult {
  couponToken: string
  templateName?: string
  kind?: GrantKind
  expireAt?: string
}

export const couponApi = {
  /** 我的待领取列表（登录态） */
  pendingGrants: () => http.get<{ grants: PendingGrant[] }>(API_ENDPOINTS.couponGrantPending),
  /** 领取：绑 claimedUserId + grant 置 CLAIMED；幂等（已领取返回成功） */
  claimGrant: (grantId: string) =>
    http.post<ClaimGrantResult>(API_ENDPOINTS.couponGrantClaim(grantId)),
  /** 弹窗展示回执：touchStatus PENDING→POPPED、displayedAt/displayCount */
  displayedGrant: (grantId: string) => http.post<null>(API_ENDPOINTS.couponGrantDisplayed(grantId)),
}
