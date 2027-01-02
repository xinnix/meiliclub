/**
 * 跨店扫美容师企微码 → 门店槽位随美容师切换（方案 C）的待提示：
 * - 服务端在成功切换后持久化待提示，GET /channel/binding 随结果下发 switchNotice；
 * - 用户关闭弹窗时调 ack 清服务端状态，并在本地按 bindingId 记已关闭，保证同一 bindingId 只提示一次
 *   （ack 请求失败时本地也不会在本次/后续进入重复弹）。
 */
import type { ChannelSwitchNotice } from '@/api/channel'

export function switchNoticeAckStorageKey(bindingId: string): string {
  return `store_switch_notice_acked_${bindingId}`
}

export function isSwitchNoticeAckedLocally(bindingId: string): boolean {
  try {
    return uni.getStorageSync(switchNoticeAckStorageKey(bindingId)) === true
  } catch {
    return false
  }
}

export function markSwitchNoticeAckedLocally(bindingId: string): void {
  try {
    uni.setStorageSync(switchNoticeAckStorageKey(bindingId), true)
  } catch {
    // 静默降级：服务端 ack 仍会清除待提示
  }
}

/** 待展示的切换提示：无提示，或同一 bindingId 本地已关闭 → null */
export function pickVisibleSwitchNotice(
  notice?: ChannelSwitchNotice | null,
): ChannelSwitchNotice | null {
  if (!notice?.bindingId) return null
  if (isSwitchNoticeAckedLocally(notice.bindingId)) return null
  return notice
}

/** 弹窗正文：新门店 + 新美容师 + 消耗 1 次换绑 + 12 个月剩余次数 */
export function buildSwitchNoticeText(
  notice: Pick<ChannelSwitchNotice, 'storeName' | 'staffName' | 'remainingRebinds'>,
): string {
  return `门店已切换为【${notice.storeName}】，美容师【${notice.staffName}】；本次切换消耗 1 次换绑机会（12 个月内限 2 次，剩余 ${notice.remainingRebinds} 次）`
}
