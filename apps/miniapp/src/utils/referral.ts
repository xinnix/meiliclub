/**
 * 推荐归因链路（小程序侧）：
 * 1. 分享卡片带 ?ref=<推荐码> → App.onShow / 落地页 onLoad 捕获 → savePendingRef 存本地
 *    （同步记入 lastShareRef，供老客下单空写继承推荐人门店/美容师兜底）
 * 2. 登录态就绪后（静默登录新登、已有 token 冷/热启动、登录页完成）tryBindPending 静默提交
 *    （幂等并发去重，失败保留 pending 下次重试）
 * 3. 分享出去的路径由 getMyCodeSync / buildSharePath 统一追加我的推荐码
 */
import type { ReferralBoundSource } from '@meiliclub/shared'
import { referralApi } from '@/api/referral'

export const PENDING_KEY = 'referral_pending_code'
export const SOURCE_KEY = 'referral_pending_source'
export const MY_CODE_KEY = 'referral_my_code'
export const LAST_SHARE_REF_KEY = 'referral_last_share_code'
export const LAST_SHARE_REF_AT_KEY = 'referral_last_share_at'

/** 近期分享推荐码有效期（7 天，防历史过期码误绑） */
const LAST_SHARE_REF_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** 并发去重：短时间内 App.onShow / 静默登录 / 页面 onLoad 多次触发只发一次 bind 请求 */
let bindInflight: Promise<void> | null = null
let myCodeInflight: Promise<string> | null = null

function normalizeRefCode(raw: string): string {
  return raw.trim().toUpperCase()
}

/** 落地页或 App.onShow 捕获推荐码（商品页 / 商城首页 / 测肤入口共用） */
export function savePendingRef(code: string, source: ReferralBoundSource = 'SHARE_PRODUCT') {
  const normalized = normalizeRefCode(String(code || ''))
  if (!normalized) return
  uni.setStorageSync(PENDING_KEY, normalized)
  uni.setStorageSync(SOURCE_KEY, source)
  uni.setStorageSync(LAST_SHARE_REF_KEY, normalized)
  uni.setStorageSync(LAST_SHARE_REF_AT_KEY, Date.now())
}

/**
 * 读取近期通过分享进站携带的推荐码（优先未消费的 pending，其次 7 天内 lastShareRef）。
 * 供下单 createOrder 透传 referralCode：即使老客 /referral/bind 被拒或首单存在短竞态，
 * 服务端仍可空写继承推荐人门店/美容师。
 */
export function getLastShareRef(now: number = Date.now()): string {
  const pending = (uni.getStorageSync(PENDING_KEY) as string) || ''
  if (pending) return normalizeRefCode(pending)

  const saved = (uni.getStorageSync(LAST_SHARE_REF_KEY) as string) || ''
  if (!saved) return ''
  const savedAt = Number(uni.getStorageSync(LAST_SHARE_REF_AT_KEY) || 0)
  if (savedAt > 0 && now - savedAt > LAST_SHARE_REF_TTL_MS) {
    clearLastShareRef()
    return ''
  }
  return normalizeRefCode(saved)
}

/** 下单成功或登出时清理近期分享推荐码 */
export function clearLastShareRef(): void {
  uni.removeStorageSync(LAST_SHARE_REF_KEY)
  uni.removeStorageSync(LAST_SHARE_REF_AT_KEY)
}

/** 登录态就绪后调用：静默绑定 pending 推荐码（并发去重，不阻塞主流程，结果不弹窗） */
export async function tryBindPending(): Promise<void> {
  if (!uni.getStorageSync('token')) return
  const code = (uni.getStorageSync(PENDING_KEY) as string) || ''
  if (!code) return
  if (bindInflight) return bindInflight

  const source = (uni.getStorageSync(SOURCE_KEY) as ReferralBoundSource) || 'SHARE_PRODUCT'
  bindInflight = (async () => {
    try {
      await referralApi.bind({ code, source })
      // 绑定成功（含幂等重放）后清掉 pending，避免反复提交；lastShareRef 留至下单成功或过期
      uni.removeStorageSync(PENDING_KEY)
      uni.removeStorageSync(SOURCE_KEY)
      uni.removeStorageSync(MY_CODE_KEY) // 新会话，缓存作废
      warmMyCode()
    } catch {
      // 失败保留 pending：可能是网络抖动（可重试）；老客/无效码由服务端拒绝，不影响主流程
    } finally {
      bindInflight = null
    }
  })()
  return bindInflight
}

/** 登出时清码（避免串号） */
export function clearReferralLocal(): void {
  uni.removeStorageSync(MY_CODE_KEY)
  clearLastShareRef()
}

/** 我的推荐码同步读（仅缓存，不发请求；分享回调等同步场景用） */
export function getMyCodeSync(): string {
  return (uni.getStorageSync(MY_CODE_KEY) as string) || ''
}

/** 我的推荐码：优先缓存；未登录返回空串（并发去重） */
export async function getMyCode(): Promise<string> {
  if (!uni.getStorageSync('token')) return ''
  const cached = getMyCodeSync()
  if (cached) return cached
  if (myCodeInflight) return myCodeInflight

  myCodeInflight = (async () => {
    try {
      const res = await referralApi.getOverview()
      const code = res.data?.referralCode || ''
      if (code) uni.setStorageSync(MY_CODE_KEY, code)
      return code
    } catch {
      return ''
    } finally {
      myCodeInflight = null
    }
  })()
  return myCodeInflight
}

/** 预热推荐码缓存（登录用户进落地页/登录完成后后台拉取，供同步分享回调使用） */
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

/** 根据启动/展示路径推断推荐来源 */
export function resolveShareSourceByPath(path?: string): ReferralBoundSource {
  if (!path) return 'SHARE_PRODUCT'
  if (path.startsWith('pages/skin/')) return 'SHARE_SKIN'
  if (path.startsWith('pages/mall/')) return 'SHARE_MALL'
  return 'SHARE_PRODUCT'
}

/**
 * App.onShow 全局捕获分享卡推荐码（覆盖商品页 / 商城页 / 测肤页冷热启动）。
 * - 朋友圈单页模式（scene 1154）无登录态，不捕获；
 * - 若当前已有登录态，捕获后立即静默触发 tryBindPending，根除已登录未下单漏绑。
 */
export function captureShareRefFromLaunch(options?: {
  path?: string
  query?: Record<string, unknown>
  scene?: number
}): void {
  if (!options?.query?.ref) return
  if (options.scene === 1154) return
  const source = resolveShareSourceByPath(options.path)
  savePendingRef(String(options.query.ref), source)
  if (uni.getStorageSync('token')) {
    void tryBindPending()
  }
}

/** 兼容旧引用别名：统一走 captureShareRefFromLaunch */
export function captureSkinShareRef(options?: {
  path?: string
  query?: Record<string, unknown>
  scene?: number
}): void {
  captureShareRefFromLaunch(options)
}
