/**
 * 静默微信登录（单例）：
 * App.onLaunch 启动（KF 订单卡/商城直购/分享卡落地等链路的前置，openid 静默建号），
 * 页面层在 token 未就绪时经 ensureSilentLogin 等待同一次请求，避免
 * 「分享直达 → onLaunch 静默登录进行中 → 页面闪『去登录』」的竞态误导。
 *
 * 登录成功即 tryBindPending 补绑 pending 推荐码（分享落地新客的归因补齐；
 * best-effort 不阻塞，失败保留 pending 由后续登录重试）。
 */
import { authApi } from '@/api/auth'
import { tryBindPending } from '@/utils/referral'

let inflight: Promise<boolean> | null = null

async function doSilentLogin(): Promise<boolean> {
  if (uni.getStorageSync('token')) return true
  try {
    const codeRes = await uni.login({ provider: 'weixin' })
    if (!codeRes.code) return false

    const res = await authApi.wechatLogin(codeRes.code)
    uni.setStorageSync('token', res.data.accessToken)
    uni.setStorageSync('refreshToken', res.data.refreshToken)
    uni.setStorageSync('userInfo', res.data.user)
    // 推荐归因补绑（bug 修复：此前静默登录不绑 ref，分享落地新客的归因是丢的）
    void tryBindPending()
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
