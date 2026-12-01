/**
 * 站内扫码动作（首页入口 / 我的页门店卡共用）。
 * uni.scanCode 拿到码链接 → 复用启动参数解析（api/itemcode 的 parseCodeFromLaunchOptions）
 * 解出 /verify/ 密文码段 → 跳扫码入口页走品牌路由（self → 验真领取；other → 他品牌提示）。
 * 非码链接不跳页，原地 toast 提示（入口页的兜底文案留给深链场景）。
 */
import { parseCodeFromLaunchOptions } from '@/api/itemcode'

export function scanProductCode(): void {
  uni.scanCode({
    onlyFromCamera: false,
    scanType: ['qrCode'],
    success: (res) => {
      const raw = (res.result || '').trim()
      const code = parseCodeFromLaunchOptions({ q: raw })
      if (!code) {
        uni.showToast({ title: '请扫描产品包装上的二维码', icon: 'none' })
        return
      }
      // 跳入口页走品牌路由；码段落 storage 由入口页 routeToVerify 统一处理
      uni.navigateTo({ url: `/pages/scan/index?q=${encodeURIComponent(raw)}` })
    },
    fail: (err) => {
      // 用户主动取消不提示；其余失败（H5 不支持扫码等）给可读文案
      if (!/cancel/i.test(err?.errMsg || '')) {
        uni.showToast({ title: '当前环境不支持扫码，请在微信小程序中使用', icon: 'none' })
      }
    },
  })
}
