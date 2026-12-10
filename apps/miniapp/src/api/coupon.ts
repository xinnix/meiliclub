/**
 * 券发放反馈 API（CouponGrant 待领取 → 用户确认领取；二期加积分到账通知）
 *
 * 契约见 coupongrant-c2-worker-spec.md / coupongrant2-d2-worker-spec.md（字段名与后端对齐，联调期不改名）：
 * - pendingGrants() → { grants, subscribeTmplId }（后端已过滤未过期未领取，按创建时间倒序；
 *   subscribeTmplId=券到账订阅消息模板 id，null=未配置不调订阅授权）
 * - claimGrant(grantId) → 券摘要 + couponToken（REDEEM 卡「去使用」要带）
 * - displayedGrant(grantId) → 空成功（弹窗展示回执）
 * - pendingPointsNotices() → { notices: PointsNotice[] }（PENDING，按 createdAt 倒序）
 * - displayedPointsNotice(noticeId) → 空成功（积分通知知悉回执，幂等）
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

/** GET /mall/coupon-grants/pending 响应 data */
export interface PendingGrantsPayload {
  grants: PendingGrant[]
  /** 券到账提醒订阅消息模板 id（服务端未配置时为 null，前端不调起订阅授权） */
  subscribeTmplId: string | null
}

/** 积分到账通知条目（points-notices/pending 列表项；营销发放积分的到账确认） */
export interface PointsNotice {
  noticeId: string
  /** 到账积分变动值（正数） */
  delta: number
  /** 入账原因文案（取积分流水 reason） */
  reason: string
  /** ISO 时间串 */
  createdAt: string
}

export const couponApi = {
  /** 我的待领取列表（登录态） */
  pendingGrants: () => http.get<PendingGrantsPayload>(API_ENDPOINTS.couponGrantPending),
  /** 领取：绑 claimedUserId + grant 置 CLAIMED；幂等（已领取返回成功） */
  claimGrant: (grantId: string) =>
    http.post<ClaimGrantResult>(API_ENDPOINTS.couponGrantClaim(grantId)),
  /** 弹窗展示回执：touchStatus PENDING→POPPED、displayedAt/displayCount */
  displayedGrant: (grantId: string) => http.post<null>(API_ENDPOINTS.couponGrantDisplayed(grantId)),
  /** 我的积分到账通知（PENDING，createdAt 倒序） */
  pendingPointsNotices: () =>
    http.get<{ notices: PointsNotice[] }>(API_ENDPOINTS.pointsNoticePending),
  /** 积分通知知悉回执：touchStatus PENDING→DISPLAYED；幂等 */
  displayedPointsNotice: (noticeId: string) =>
    http.post<null>(API_ENDPOINTS.pointsNoticeDisplayed(noticeId), {}),
}
