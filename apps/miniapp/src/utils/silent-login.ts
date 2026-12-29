/**
 * 静默微信登录（单例）：
 * App.onLaunch 启动（KF 订单卡/商城直购/分享卡落地等链路的前置，openid 静默建号），
 * 页面层在 token 未就绪时经 ensureSilentLogin 等待同一次请求，避免
 * 「分享直达 → onLaunch 静默登录进行中 → 页面闪『去登录』」的竞态误导。
 *
 * 登录态就绪即 tryBindPending 补绑 pending 推荐码并预热我的推荐码缓存（无论新登录还是已有 token）。
 */
import { authApi } from '@/api/auth'
import { tryBindPending, warmMyCode } from '@/utils/referral'

let inflight: Promise<boolean> | null = null

async function doSilentLogin(): Promise<boolean> {
  if (uni.getStorageSync('token')) {
    // 已有 token（如冷/热启动老会话未下过单）：仍须消费 pending ref 并预热我的推荐码
    void tryBindPending()
    warmMyCode()
    return true
  }
  try {
    const codeRes = await uni.login({ provider: 'weixin' })
    if (!codeRes.code) return false

    const res = await authApi.wechatLogin(codeRes.code)
    uni.setStorageSync('token', res.data.accessToken)
    uni.setStorageSync('refreshToken', res.data.refreshToken)
    uni.setStorageSync('userInfo', res.data.user)
    // 推荐归因补绑 + 推荐码预热
    void tryBindPending()
    warmMyCode()
    return true
  } catch {
    // 静默失败不提示，保持未登录态（非微信平台/网络失败），由页面登录引导兜底
    return false
  }
}

/** 确保静默登录完成：幂等复用进行中的请求；已登录立即返回 true */
export function ensureSilentLogin(): Promise<boolean> {
  if (!inflight) {
    inflight = doSilentLogin().finally(() => {
      inflight = null
    })
  }
  return inflight
}

/** 静默登录是否进行中（页面 gate 判断「等待」而非立即显示「去登录」） */
export function isSilentLoginInflight(): boolean {
  return inflight !== null
}
