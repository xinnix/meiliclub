/**
 * 登录取消守卫（审核合规）
 *
 * 背景：微信审核要求「需为用户提供显著有效的可取消/拒绝或返回按钮，
 * 不得反复弹窗或强制用户进行登录才能体验」。
 *
 * 用户在登录页取消/返回后，各页面 onShow 守卫不得再次自动跳转登录页，
 * 避免形成「返回 → 又跳登录」的强制循环；改为展示可浏览的空态或轻提示，
 * 由用户主动点击「去登录」再次进入登录流程。
 */

const STORAGE_KEY = 'login_cancelled_at'

/** 取消登录后的冷却期：期内所有 onShow 守卫不再自动跳转登录页 */
const CANCEL_COOLDOWN_MS = 10 * 60 * 1000

/** 登录页退出且未完成登录时调用：记录取消时间 */
export function markLoginCancelled() {
  try {
    uni.setStorageSync(STORAGE_KEY, Date.now())
  } catch {
    // 存储失败不影响主流程
  }
}

/** 登录成功后清除取消标记，恢复正常守卫 */
export function clearLoginCancelled() {
  try {
    uni.removeStorageSync(STORAGE_KEY)
  } catch {
    // 存储失败不影响主流程
  }
}

/** 用户近期是否取消过登录（冷却期内页面不得自动跳转登录页） */
export function isLoginRecentlyCancelled(): boolean {
  try {
    const at = uni.getStorageSync(STORAGE_KEY) as number | ''
    return !!at && Date.now() - Number(at) < CANCEL_COOLDOWN_MS
  } catch {
    return false
  }
}
