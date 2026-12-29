import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('商品分享与购后美容师企微引导静态守卫', () => {
  it('商品详情页具备页内分享按钮、同步 onShareAppMessage 与 onShareTimeline', () => {
    const content = readFileSync(path.join(SRC_DIR, 'pages/product/detail.vue'), 'utf8')
    expect(content).toContain('open-type="share"')
    expect(content).toContain('onShareAppMessage(() =>')
    expect(content).not.toContain('onShareAppMessage(async')
    expect(content).toContain('onShareTimeline(() =>')
    expect(content).toContain('tryBindPending')
  })

  it('支付结果页、订单详情页与我的门店页均注册微信小程序联系我插件组件', () => {
    for (const rel of [
      'pages/order/result.vue',
      'pages/order/detail.vue',
      'pages/store/bound.vue',
    ]) {
      const content = readFileSync(path.join(SRC_DIR, rel), 'utf8')
      expect(content, `${rel} 缺少 contact-plugin-cell 插件声明`).toMatch(
        /contact-plugin-cell['"]?:\s*['"]plugin:\/\/contactPlugin\/cell['"]/,
      )
    }
  })

  it('beauticianOrderGuideCard 复用 AdvisorCell 且不使用 WXML 保留名 hidden', () => {
    const content = readFileSync(
      path.join(SRC_DIR, 'components/BeauticianOrderGuideCard.vue'),
      'utf8',
    )
    expect(content).toContain('<AdvisorCell')
    expect(content).not.toMatch(/\bconst\s+hidden\b/)
  })
})
