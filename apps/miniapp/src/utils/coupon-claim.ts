/**
 * 领券弹窗频控（券发放反馈 C2）
 *
 * 规则：当天被「先不领」过则不再自动弹（跨天 key 自然失效；旧 key 不清理也无妨，
 * 参照首页 todayTip 游标 storage 的跨天既有模式）。待领取仍可在券包页领。
 */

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
