/**
 * 员工会话（D5-B 员工钱包兑换）：staffapp「去兑换」跳入的登录态承接。
 *
 * 链路（拆分方案 §4.10：员工端只显余额明细并跳转，兑换在商城）：
 * staffapp 持有的商城会话 token（meiliclub 签发的 StaffJwt）经微信
 * navigateToMiniProgram extraData 交接 → 本端落 storage → 员工页直调
 * /api/staff/*（Bearer 该 token，StaffJwtGuard 验签）。
 *
 * 与顾客登录（storage 'token'）完全隔离：不同 key、不同刷新语义——
 * 员工 token 无 refresh 通道（staffapp 侧重签），过期一律提示「从员工端重新进入」。
 */

import { API_CONFIG } from '@/config/api'

const STAFF_SESSION_KEY = 'staff_session'

export interface StaffSession {
  token: string
  /** 毫秒时间戳（缺省按 2 小时保守处理，与 staffapp mall.ts 同口径） */
  expireAt: number
  name?: string
}

export function getStaffSession(): StaffSession | null {
  try {
    const s = uni.getStorageSync(STAFF_SESSION_KEY) as StaffSession | undefined
    if (s && s.token && s.expireAt > Date.now() + 30 * 1000) return s
  } catch {
    // storage 不可用按无会话处理
  }
  return null
}

export function setStaffSession(session: StaffSession) {
  uni.setStorageSync(STAFF_SESSION_KEY, session)
}

export function clearStaffSession() {
  try {
    uni.removeStorageSync(STAFF_SESSION_KEY)
  } catch {
    // ignore
  }
}

/**
 * 从跨小程序跳转的 referrerInfo 落员工会话（App.onShow 每次前台都调，幂等覆盖）。
 * extraData 形态（staffapp 侧约定）：{ staffToken, expireAt?, name? }；非员工跳入静默忽略。
 */
export function captureStaffSessionFromLaunch(options: {
  referrerInfo?: { extraData?: Record<string, unknown> }
}) {
  const extra = options?.referrerInfo?.extraData
  if (!extra || typeof extra !== 'object') return false
  const token = typeof extra.staffToken === 'string' ? extra.staffToken : ''
  if (!token) return false
  const expireAt =
    typeof extra.expireAt === 'number' && extra.expireAt > 0
      ? extra.expireAt
      : Date.now() + 2 * 60 * 60 * 1000
  setStaffSession({
    token,
    expireAt,
    name: typeof extra.name === 'string' ? extra.name : undefined,
  })
  return true
}

interface StaffRequestConfig {
  showLoading?: boolean
  loadingText?: string
}

interface StaffEnvelope<T> {
  success?: boolean
  data?: T
  message?: string
}

/**
 * 员工会话请求：Bearer 员工 token；401 清会话并抛可读错误（无刷新通道）。
 * 响应经 TransformInterceptor 包 {success, data}，此处统一剥壳。
 */
export function staffRequest<T = unknown>(
  url: string,
  method: 'GET' | 'POST' = 'GET',
  data?: unknown,
  config: StaffRequestConfig = {},
): Promise<T> {
  const session = getStaffSession()
  if (!session) {
    return Promise.reject(new Error('请从员工端重新进入（会话不存在）'))
  }
  if (config.showLoading) uni.showLoading({ title: config.loadingText || '加载中...' })
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: API_CONFIG.baseURL + url,
      method,
      data: data as Record<string, unknown> | undefined,
      header: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.token}`,
      },
      timeout: API_CONFIG.timeout,
      success: (res) => {
        if (config.showLoading) uni.hideLoading()
        if (res.statusCode === 401 || res.statusCode === 403) {
          clearStaffSession()
          reject(new Error('登录状态已过期，请从员工端重新进入'))
          return
        }
        const body = (res.data || {}) as StaffEnvelope<T>
        if (res.statusCode >= 200 && res.statusCode < 300 && body.success !== false) {
          resolve(body.data as T)
        } else {
          reject(new Error(body.message || `请求失败(HTTP ${res.statusCode})`))
        }
      },
      fail: (err) => {
        if (config.showLoading) uni.hideLoading()
        reject(new Error(err.errMsg || '网络请求失败'))
      },
    })
  })
}
