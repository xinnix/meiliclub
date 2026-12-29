/**
 * 新人礼首页弹窗频控：
 * 当天被用户关闭后不再自动弹出（key 含本地日期 yyyymmdd，跨天自然失效）。
 * 首页轻入口卡片不受弹窗关闭影响，领完后自动隐藏。
 */
import { todayCompact } from './coupon-claim'

export function welcomeGiftDismissedStorageKey(packId?: string): string {
  const suffix = packId ? `${packId}_${todayCompact()}` : todayCompact()
  return `welcome_gift_popup_dismissed_${suffix}`
}

export function isWelcomeGiftPopupDismissedToday(packId?: string): boolean {
  try {
    return (
      uni.getStorageSync(welcomeGiftDismissedStorageKey(packId)) === true ||
      uni.getStorageSync(`welcome_gift_popup_dismissed_${todayCompact()}`) === true
    )
  } catch {
    return false
  }
}

export function markWelcomeGiftPopupDismissedToday(packId?: string): void {
  try {
    uni.setStorageSync(welcomeGiftDismissedStorageKey(packId), true)
    uni.setStorageSync(`welcome_gift_popup_dismissed_${todayCompact()}`, true)
  } catch {
    // 静默降级
  }
}
