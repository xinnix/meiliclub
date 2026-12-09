import { CHANNELS_FINDER_USER_NAME } from '@/config/channels'

/**
 * 视频号直播卡逻辑（wx.getChannelsLiveInfo / getChannelsLiveNoticeInfo）
 *
 * 设计约束（官方文档 https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/channels-live.html）：
 * - get 类回调不继承用户点击事件：openChannelsLive / reserveChannelsLive
 *   只能在用户点击回调里、用挂载时缓存的数据直接调用，禁止放进 get 的回调链。
 * - 遵守《接口调用频率规范》：不轮询；同一会话内存缓存（约 5 分钟）内不重复拉取，
 *   失败结果同样入缓存，避免主体不一致（100008）时反复打失败调用。
 * - 降级红线：配置缺 finderUserName、wx API 不存在、接口 fail（100008 等）、
 *   H5/非微信端——一律静默不渲染，禁止 toast/dialog，禁止阻塞页面。
 */

type WxApi = WechatMiniprogram.Wx
type LiveInfo = WechatMiniprogram.GetChannelsLiveInfoSuccessCallbackResult
type NoticeInfo = WechatMiniprogram.GetChannelsLiveNoticeInfoSuccessCallbackResult

/** 卡片视图模型：kind='live' 直播中；kind='notice' 有可预约预告；其余一律 null（不渲染） */
export type ChannelsLiveCardView =
  | { kind: 'live'; headUrl: string; nickname: string }
  | { kind: 'notice'; headUrl: string; startTime: string; noticeId: string }

export interface ChannelsLiveSnapshot {
  live: LiveInfo | null
  notice: NoticeInfo | null
}

/** 预约弹窗 state → 轻提示（官方 state 表）；不在此表的 state 或 undefined 一律不打扰 */
const RESERVE_STATE_TOASTS: Record<number, string> = {
  6: '预约成功，开播提醒已设置',
  7: '已取消预约',
}

/** 会话内存缓存（约 5 分钟，同一次启动内共享；小程序无持久化要求，不落 storage） */
const CACHE_TTL = 5 * 60 * 1000
let snapshotCache: { key: string; at: number; snapshot: ChannelsLiveSnapshot } | null = null

/** 全局 wx 只在此处出现；H5/非微信端编译产物为恒 undefined（#ifdef 裁剪） */
function getWxApi(): WxApi | undefined {
  // #ifdef MP-WEIXIN
  // typeof 兜底：低版本基础库或异常环境下 wx 不存在也不抛错
  if (typeof wx !== 'undefined') {
    return wx
  }
  // #endif
  return undefined
}

function fetchLiveInfo(finderUserName: string): Promise<LiveInfo | null> {
  // #ifdef MP-WEIXIN
  const wxApi = getWxApi()
  if (typeof wxApi?.getChannelsLiveInfo === 'function') {
    return new Promise((resolve) => {
      wxApi.getChannelsLiveInfo({
        finderUserName,
        success: (res) => resolve(res),
        fail: (err) => {
          // 100008（视频号需要认证/主体不一致）等失败一律静默降级
          console.warn('[channelsLive] getChannelsLiveInfo fail:', err?.errMsg)
          resolve(null)
        },
      })
    })
  }
  // #endif
  return Promise.resolve(null)
}

function fetchNoticeInfo(finderUserName: string): Promise<NoticeInfo | null> {
  // #ifdef MP-WEIXIN
  const wxApi = getWxApi()
  if (typeof wxApi?.getChannelsLiveNoticeInfo === 'function') {
    return new Promise((resolve) => {
      wxApi.getChannelsLiveNoticeInfo({
        finderUserName,
        success: (res) => resolve(res),
        fail: (err) => {
          console.warn('[channelsLive] getChannelsLiveNoticeInfo fail:', err?.errMsg)
          resolve(null)
        },
      })
    })
  }
  // #endif
  return Promise.resolve(null)
}

/**
 * 取直播/预告快照（缓存 TTL 内直接复用；finderUserName 未配置返回 null，不发任何调用）。
 * 任一接口 fail 时该字段为 null —— 由 pickChannelsLiveView 统一判定为不渲染。
 */
export async function getChannelsLiveSnapshot(
  finderUserName = CHANNELS_FINDER_USER_NAME,
): Promise<ChannelsLiveSnapshot | null> {
  if (!finderUserName) return null

  const cached = snapshotCache
  if (cached && cached.key === finderUserName && Date.now() - cached.at < CACHE_TTL) {
    return cached.snapshot
  }

  const [live, notice] = await Promise.all([
    fetchLiveInfo(finderUserName),
    fetchNoticeInfo(finderUserName),
  ])
  const snapshot = { live, notice }
  snapshotCache = { key: finderUserName, at: Date.now(), snapshot }
  return snapshot
}

/** 三态判定：直播中 > 可预约预告（未在直播）> 其余不渲染；任一接口缺失/fail → 不渲染 */
export function pickChannelsLiveCardView(
  live: LiveInfo | null,
  notice: NoticeInfo | null,
): ChannelsLiveCardView | null {
  if (!live || !notice) return null
  if (live.status === 2) {
    return { kind: 'live', headUrl: live.headUrl || '', nickname: live.nickname || '' }
  }
  // 走到这里必然未在直播（status===2 已被上面的分支吃掉）
  if (notice.status === 0 && notice.reservable && notice.noticeId) {
    return {
      kind: 'notice',
      headUrl: notice.headUrl || '',
      startTime: notice.startTime || '',
      noticeId: notice.noticeId,
    }
  }
  return null
}

/** 开播时间展示：startTime 为毫秒时间戳字符串，非法/缺失返回 ''（模板侧隐藏时间行） */
export function formatNoticeStartTime(timestamp: string): string {
  const ms = Number(timestamp)
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 进入直播间。必须在用户点击回调里直接调用（传入挂载时缓存的 finderUserName），
 * feedId/nonceId 基础库 2.19.2+ 可省略；低版本库 openChannelsLive 不存在则静默。
 * finderUserName 走运行时参数而非模块常量直引：配置为空串时若在函数内直引常量，
 * 构建期常量折叠会把整个函数坍缩成空并被 tree-shake 掉（调用点一并消失）。
 */
export function openChannelsLive(finderUserName: string): void {
  // #ifdef MP-WEIXIN
  if (!finderUserName) return
  const wxApi = getWxApi()
  if (typeof wxApi?.openChannelsLive !== 'function') return
  wxApi.openChannelsLive({
    finderUserName,
    fail: (err) => console.warn('[channelsLive] openChannelsLive fail:', err?.errMsg),
  })
  // #endif
}

/**
 * 预约直播。必须在用户点击回调里直接调用（用挂载时缓存的 noticeId）；
 * 官方参数仅需 noticeId；按返回 state 给轻提示，其余情况静默。
 */
export function reserveChannelsLive(noticeId: string): void {
  // #ifdef MP-WEIXIN
  if (!noticeId) return
  const wxApi = getWxApi()
  if (typeof wxApi?.reserveChannelsLive !== 'function') return
  wxApi.reserveChannelsLive({
    noticeId,
    success: (res) => {
      const state = (res as { state?: number }).state
      const toast = state != null ? RESERVE_STATE_TOASTS[state] : undefined
      if (toast) {
        uni.showToast({ title: toast, icon: 'none' })
      }
      // state 2=直播中微信接管前往、1/3/4/5/8/9/10=未完成预约或预告失效，均不打扰
    },
    fail: (err) => console.warn('[channelsLive] reserveChannelsLive fail:', err?.errMsg),
  })
  // #endif
}
