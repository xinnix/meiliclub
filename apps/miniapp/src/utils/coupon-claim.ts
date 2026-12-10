/**
 * 领券弹窗频控与展示队列（券发放反馈 C2 + 二期 D2）
 *
 * 频控规则：当天被「先不领」过则不再自动弹（跨天 key 自然失效；旧 key 不清理也无妨，
 * 参照首页 todayTip 游标 storage 的跨天既有模式）。待领取仍可在券包页领。
 * 二期语义：积分「知道了」是确认不是拒绝——确认后项即出队、不落频控；
 * 频控（dismissed key）只由关闭弹窗（先不领/✕/遮罩）触发。
 */
import type { PendingGrant, PointsNotice } from '@/api/coupon'

/** 本地日期串 yyyymmdd（本地时区，跨天即换 storage key） */
export function todayCompact(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}${mm}${dd}`
}

/** 频控 key：claim_popup_dismissed_<yyyymmdd> */
export function claimDismissedStorageKey(): string {
  return `claim_popup_dismissed_${todayCompact()}`
}

/** 当天是否已被「先不领」过（storage 读失败按未 dismiss 处理，宁可多弹不打扰领取） */
export function isClaimPopupDismissedToday(): boolean {
  try {
    return uni.getStorageSync(claimDismissedStorageKey()) === true
  } catch {
    return false
  }
}

/** 记录当天「先不领」（storage 写失败静默：频控失效只是多弹一次） */
export function markClaimPopupDismissedToday(): void {
  try {
    uni.setStorageSync(claimDismissedStorageKey(), true)
  } catch {
    // 静默
  }
}

// ─── 展示队列（二期 D2：券 + 积分到账通知合并）──────────────────

/** 弹窗展示队列项：COUPON 待领券 / POINTS 积分到账通知 */
export type ClaimQueueItem =
  | { type: 'COUPON'; grant: PendingGrant }
  | { type: 'POINTS'; notice: PointsNotice }

/**
 * 合并券待领与积分到账通知为一个展示队列。
 *
 * 排序口径：COUPON 在前、POINTS 在后，各源保持后端下发顺序（均为 createdAt 倒序）。
 * 契约里 grants 列表项没有 createdAt（coupongrant2 契约定死），无法做跨源时间戳混排，
 * 取「券优先」：领券是转化动作，积分只是确认，确认卡不该把券挤到后面；
 * 积分通知通常晚于券发放，券在前也接近「先到先弹」的直觉。
 */
export function mergeClaimQueue(grants: PendingGrant[], notices: PointsNotice[]): ClaimQueueItem[] {
  return [
    ...grants.map((grant) => ({ type: 'COUPON' as const, grant })),
    ...notices.map((notice) => ({ type: 'POINTS' as const, notice })),
  ]
}

/**
 * 积分「知道了」：按 noticeId 出队（只出队，不落频控——确认不是拒绝）。
 * noticeId 不在队列时原样返回；其余项（含 COUPON）原序保留。
 */
export function ackPointsNotice(queue: ClaimQueueItem[], noticeId: string): ClaimQueueItem[] {
  const idx = queue.findIndex((item) => item.type === 'POINTS' && item.notice.noticeId === noticeId)
  if (idx < 0) return queue
  return [...queue.slice(0, idx), ...queue.slice(idx + 1)]
}

/**
 * 券到账订阅消息授权（一次性模板）：必须在用户 tap 手势上下文内同步调起（微信硬约束）。
 * 结果不阻塞不改变领取流程——授权成功/拒绝/调起失败/同步抛错/端上无此 API（H5）
 * 一律静默 resolve，调用方 await 后继续 claim 即可。
 */
export function requestSubscribeOnce(tmplId: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof uni.requestSubscribeMessage !== 'function') {
      resolve() // H5 等无订阅消息能力的端：静默跳过
      return
    }
    try {
      uni.requestSubscribeMessage({
        tmplIds: [tmplId],
        success: () => resolve(),
        fail: () => resolve(),
      })
    } catch {
      resolve()
    }
  })
}
