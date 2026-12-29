/**
 * 美容师引导卡纯逻辑（绑门店补全 B2，item 52）
 *
 * 三态判定（触点归一 B4 卡抽取）：有美容师显卡 / 无美容师且门店活码启用显
 * 「加门店美容师」/ 都无不渲染。高亮引导（B2 挂点①②）共用文案常量；
 * 频控：关闭记日期 yyyymmdd，7 天内不再高亮（跨第 7 天自动恢复），
 * 对齐 coupon-claim 弹窗频控范式（读/写失败按未关闭处理，宁可多引导）。
 */
import type { AdvisorDelivery } from '@meiliclub/shared'
import type { ChannelLiveCode, ChannelStoreStaff } from '@/api/channel'

export type BeauticianGuideState = 'staff' | 'staff_pending_wecom' | 'add' | 'none'

/**
 * 美容师卡四态判定：
 * - 有美容师且已确认加企微（默认 true 兼容旧调用）→ staff；
 * - 有美容师但未加企微（如商品分享继承）→ staff_pending_wecom（展示美容师信息 + 引导加个人/门店企微）；
 * - 无美容师且门店活码 ACTIVE → add；
 * - 否则 → none（不渲染）。
 */
export function resolveBeauticianGuideState(
  staff: ChannelStoreStaff | null | undefined,
  liveCode: ChannelLiveCode | null | undefined,
  options?: { staffWecomAdded?: boolean; staffDelivery?: AdvisorDelivery | null },
): BeauticianGuideState {
  if (staff) {
    if (options?.staffWecomAdded === false) return 'staff_pending_wecom'
    return 'staff'
  }
  if (liveCode?.status === 'ACTIVE') return 'add'
  return 'none'
}

/** 高亮引导标题（bound 页顶卡与 verify 页成功态卡共用文案） */
export const BEAUTICIAN_GUIDE_HEADLINE = '选一位门店美容师，到店有人接待'

/** 频控 key：值 = 关闭日期 yyyymmdd（本地时区） */
export const BEAUTICIAN_GUIDE_DISMISSED_KEY = 'beautician_guide_dismissed'

/** 关闭后不再高亮的天数：关闭日起第 0–7 天抑制，第 8 天自动恢复 */
const SUPPRESS_DAYS = 7

const COMPACT_DATE_RE = /^\d{8}$/

/** 本地日期串 yyyymmdd */
export function toCompactDate(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}${mm}${dd}`
}

/** yyyymmdd → 本地当零点；非法输入返回 null */
export function parseCompactDate(raw: string): Date | null {
  if (!COMPACT_DATE_RE.test(raw)) return null
  const year = Number(raw.slice(0, 4))
  const month = Number(raw.slice(4, 6))
  const day = Number(raw.slice(6, 8))
  const d = new Date(year, month - 1, day)
  // 反解校验：20269999 这类越界值 new Date 会进位，须拒绝
  return toCompactDate(d) === raw ? d : null
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** 记录关闭日期（写失败静默：频控失效只是下次仍高亮） */
export function dismissBeauticianGuide(now: Date = new Date()): void {
  try {
    uni.setStorageSync(BEAUTICIAN_GUIDE_DISMISSED_KEY, toCompactDate(now))
  } catch {
    // 静默
  }
}

/** 高亮是否被频控抑制：关闭日起 7 天内 true；无记录/非法值/读失败 = 未关闭 */
export function isBeauticianGuideSuppressed(now: Date = new Date()): boolean {
  try {
    const raw = uni.getStorageSync(BEAUTICIAN_GUIDE_DISMISSED_KEY)
    if (typeof raw !== 'string') return false
    const dismissedDay = parseCompactDate(raw)
    if (!dismissedDay) return false
    const elapsedDays = Math.round(
      (startOfDay(now).getTime() - dismissedDay.getTime()) / (24 * 60 * 60 * 1000),
    )
    return elapsedDays >= 0 && elapsedDays <= SUPPRESS_DAYS
  } catch {
    return false
  }
}
