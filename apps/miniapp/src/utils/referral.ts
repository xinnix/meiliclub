/**
 * 推荐归因链路（小程序侧）：
 * 1. 分享卡片带 ?ref=<推荐码> → 落地页 onLoad 捕获 → savePendingRef 存本地
 * 2. 登录成功后 tryBindPending 静默提交（服务端校验新客/防刷，失败静默不清码可重试）
 * 3. 分享出去的路径由 buildSharePath 统一追加我的推荐码（登录后 overview 懒生成并缓存）
 *
 * 本地键均为小程序 storage，崩溃/重启后仍有效；绑定成功后清 pending。
 */
import type { ReferralBoundSource } from '@meiliclub/shared'
import { referralApi } from '@/api/referral'

const PENDING_KEY = 'referral_pending_code'
const SOURCE_KEY = 'referral_pending_source'
const MY_CODE_KEY = 'referral_my_code'

/** 落地页捕获推荐码（商品页 / 商城首页 / 测肤入口共用；测肤经 App.onShow 全局捕获） */
export function savePendingRef(code: string, source: ReferralBoundSource = 'SHARE_PRODUCT') {
  if (!code) return
  uni.setStorageSync(PENDING_KEY, code)
  uni.setStorageSync(SOURCE_KEY, source)
}

/** 登录成功后调用：静默绑定 pending 推荐码（不阻塞主流程，结果不弹窗） */
export async function tryBindPending(): Promise<void> {
  const code = uni.getStorageSync(PENDING_KEY) as string | ''
  if (!code) return
  const source = (uni.getStorageSync(SOURCE_KEY) as ReferralBoundSource) || 'SHARE_PRODUCT'
  try {
    await referralApi.bind({ code, source })
    // 绑定成功（含幂等重放）后清掉 pending，避免反复提交
    uni.removeStorageSync(PENDING_KEY)
    uni.removeStorageSync(SOURCE_KEY)
    uni.removeStorageSync(MY_CODE_KEY) // 新会话，缓存作废
  } catch {
    // 失败保留 pending：可能是网络抖动（可重试）；老客/无效码会在每次登录后静默重试一次，无副作用
  }
}

/** 登出时清码（避免串号） */
export function clearReferralLocal(): void {
  uni.removeStorageSync(MY_CODE_KEY)
}

/** 我的推荐码同步读（仅缓存，不发请求；分享回调等同步场景用） */
export function getMyCodeSync(): string {
  return (uni.getStorageSync(MY_CODE_KEY) as string) || ''
}

/** 我的推荐码：优先缓存；未登录返回空串 */
export async function getMyCode(): Promise<string> {
  if (!uni.getStorageSync('token')) return ''
  const cached = getMyCodeSync()
  if (cached) return cached
  try {
    const res = await referralApi.getOverview()
    const code = res.data?.referralCode || ''
    if (code) uni.setStorageSync(MY_CODE_KEY, code)
    return code
  } catch {
    return ''
  }
}

/** 预热推荐码缓存（登录用户进落地页时后台拉取，供同步分享回调使用） */
export function warmMyCode(): void {
  if (uni.getStorageSync('token') && !getMyCodeSync()) {
    void getMyCode()
  }
}

/** 构造带推荐码的分享路径（未登录/无码时返回原路径） */
export async function buildSharePath(basePath: string): Promise<string> {
  const code = await getMyCode()
  if (!code) return basePath
  return basePath.includes('?') ? `${basePath}&ref=${code}` : `${basePath}?ref=${code}`
}

/**
 * App.onShow 全局捕获测肤分享卡推荐码（SHARE_SKIN）。
 * 选点：skin/index 是 tabBar 页，tab 页 onLoad 仅在页面实例首次创建时触发——
 * 分享卡冷启动直达有效，但小程序已在后台时热启动直达，onLoad 不会重新触发，ref 会丢；
 * App.onShow 冷/热启动均触发且参数为本次启动值（staff-session 已有同点先例）。
 * path 前缀 pages/skin/ 同时覆盖入口页卡与报告页卡两个分享点；
 * 朋友圈单页模式（scene 1154）无登录态，不捕获。
 */
export function captureSkinShareRef(options?: {
  path?: string
  query?: Record<string, unknown>
  scene?: number
}) {
  if (!options?.query?.ref) return
  if (options.scene === 1154) return
  if (!options.path?.startsWith('pages/skin/')) return
  savePendingRef(String(options.query.ref), 'SHARE_SKIN')
}
