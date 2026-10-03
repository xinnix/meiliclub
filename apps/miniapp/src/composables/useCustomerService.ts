import type { CustomerServiceEntry } from '@/api/customerService'
import { customerServiceApi } from '@/api/customerService'

/**
 * 拉起微信客服会话
 * - MP-WEIXIN：wx.openCustomerServiceChat（需小程序 appid 与企微 corpId 完成绑定）
 * - 兜底：低版本 / 跨主体 / 拉起失败时，弹窗确认后复制客服链接，引导用户在微信中打开
 */
let entryPromise: Promise<CustomerServiceEntry | null> | null = null

async function fetchEntry(): Promise<CustomerServiceEntry | null> {
  if (!entryPromise) {
    entryPromise = customerServiceApi
      .getEntry()
      .then((res) => res.data ?? null)
      .catch(() => null)
  }
  const entry = await entryPromise
  entryPromise = null
  return entry
}

function copyFallback(entry: CustomerServiceEntry, reason?: string) {
  uni.showModal({
    title: '未能打开客服会话',
    content: reason
      ? `可复制客服链接，在微信中打开继续咨询（原因: ${reason}）`
      : '可复制客服链接，在微信中打开继续咨询',
    confirmText: '复制链接',
    success: (res) => {
      if (res.confirm) {
        uni.setClipboardData({ data: entry.url })
      }
    },
  })
}

export function useCustomerService() {
  async function open() {
    const entry = await fetchEntry()
    if (!entry?.corpId || !entry?.url) {
      uni.showToast({ title: '客服暂未配置', icon: 'none' })
      return
    }

    // #ifdef MP-WEIXIN
    if (!wx.canIUse('openCustomerServiceChat')) {
      copyFallback(entry, '当前基础库不支持 openCustomerServiceChat')
      return
    }
    wx.openCustomerServiceChat({
      corpId: entry.corpId,
      extInfo: { url: entry.url },
      fail: (err) => {
        console.warn('[customerService] openCustomerServiceChat fail:', err?.errMsg)
        copyFallback(entry, err?.errMsg)
      },
    })
    // #endif

    // #ifndef MP-WEIXIN
    copyFallback(entry)
    // #endif
  }

  return { open }
}
