import { describe, expect, it } from 'vitest'
import {
  AI_FAB_BOTTOM_GAP,
  AI_FAB_DEFAULT_BOTTOM_OFFSET,
  clampAiFabTop,
  computeAiFabBounds,
  isAiTabBarRoute,
  resolveAiFabTop,
} from './ai-fab-layout'

/**
 * 小芬悬浮球纵向边界单测：
 * H5 / mp-weixin 的 windowHeight 口径（tabBar 页已扣除原生 tabBar）、safe-area 避让、
 * 拖动边界 clamp、记忆位置恢复（越界时收敛而不是弹回默认）。
 */

const H5_TAB_PAGE_METRICS = {
  windowHeight: 794,
  statusBarHeight: 0,
  safeAreaBottom: 0,
  isTabBarPage: true,
  fabHeight: 44,
}
const H5_PLAIN_PAGE_METRICS = {
  windowHeight: 844,
  statusBarHeight: 0,
  safeAreaBottom: 0,
  isTabBarPage: false,
  fabHeight: 44,
}

describe('isAiTabBarRoute', () => {
  it('识别 5 个原生 tabBar 页（含 query / 尾斜杠 / 无前导斜杠），普通页返回 false', () => {
    for (const path of [
      '/pages/index',
      'pages/index',
      '/pages/index?from=share',
      '/pages/index/',
      '/pages/service/hub',
      '/pages/mall/index',
      '/pages/article/index',
      '/pages/profile/index',
    ]) {
      expect(isAiTabBarRoute(path), path).toBe(true)
    }
    for (const path of [
      '/pages/order/list',
      '/pages/product/detail',
      '/pages/service/detail',
      '/pages/assistant/index',
      '',
      null,
      undefined,
    ]) {
      expect(isAiTabBarRoute(path), String(path)).toBe(false)
    }
  })
})

describe('computeAiFabBounds', () => {
  it('h5 tabBar 页：底部上限贴近 windowHeight（已扣 50px tabBar），只留小间隙', () => {
    const b = computeAiFabBounds(H5_TAB_PAGE_METRICS)
    expect(b.minTop).toBe(76)
    expect(b.maxTop).toBe(794 - 44 - AI_FAB_BOTTOM_GAP)
    expect(b.maxTop + 44).toBe(794 - AI_FAB_BOTTOM_GAP)
    expect(b.defaultTop).toBe(b.maxTop - AI_FAB_DEFAULT_BOTTOM_OFFSET)
    expect(b.defaultTop).toBeLessThan(b.maxTop)
  })

  it('h5 普通页：底部上限到视口底部（仅留小间隙），比 tabBar 页可拖得更低', () => {
    const tab = computeAiFabBounds(H5_TAB_PAGE_METRICS)
    const plain = computeAiFabBounds(H5_PLAIN_PAGE_METRICS)
    expect(plain.maxTop).toBe(844 - 44 - AI_FAB_BOTTOM_GAP)
    expect(plain.maxTop).toBeGreaterThan(tab.maxTop)
  })

  it('mp-weixin tabBar 页：windowHeight 不含 tabBar，不再重复扣底部安全区', () => {
    const b = computeAiFabBounds({
      windowHeight: 750,
      statusBarHeight: 44,
      safeAreaBottom: 34,
      isTabBarPage: true,
      fabHeight: 44,
    })
    expect(b.minTop).toBe(100)
    expect(b.maxTop).toBe(750 - 44 - AI_FAB_BOTTOM_GAP)
  })

  it('普通页避让 safe-area-inset-bottom（iPhone 底部横条）', () => {
    const b = computeAiFabBounds({
      windowHeight: 844,
      statusBarHeight: 44,
      safeAreaBottom: 34,
      isTabBarPage: false,
      fabHeight: 44,
    })
    expect(b.minTop).toBe(100)
    expect(b.maxTop).toBe(844 - 44 - AI_FAB_BOTTOM_GAP - 34)
  })

  it('极端小窗口下 minTop / maxTop 不反转，defaultTop 仍在范围内', () => {
    const b = computeAiFabBounds({
      windowHeight: 80,
      statusBarHeight: 44,
      fabHeight: 44,
      isTabBarPage: true,
    })
    expect(b.maxTop).toBe(b.minTop)
    expect(b.defaultTop).toBe(b.minTop)
  })
})

describe('clampAiFabTop / resolveAiFabTop', () => {
  const bounds = computeAiFabBounds(H5_TAB_PAGE_METRICS)

  it('拖动边界 clamp：越界收敛到 minTop / maxTop，区间内保留并取整', () => {
    expect(clampAiFabTop(-100, bounds)).toBe(bounds.minTop)
    expect(clampAiFabTop(9999, bounds)).toBe(bounds.maxTop)
    expect(clampAiFabTop(500.4, bounds)).toBe(500)
    expect(clampAiFabTop(500.6, bounds)).toBe(501)
  })

  it('无记忆位置时使用默认位置', () => {
    expect(resolveAiFabTop(undefined, bounds)).toBe(bounds.defaultTop)
    expect(resolveAiFabTop(null, bounds)).toBe(bounds.defaultTop)
    expect(resolveAiFabTop(Number.NaN, bounds)).toBe(bounds.defaultTop)
  })

  it('记忆位置在范围内原样恢复，不弹回中间/默认位置', () => {
    expect(resolveAiFabTop(600, bounds)).toBe(600)
    expect(resolveAiFabTop(700, bounds)).toBe(700)
  })

  it('记忆位置在普通页拖到底后切回 tabBar 页：收敛到 maxTop 而不是默认位置', () => {
    const plain = computeAiFabBounds(H5_PLAIN_PAGE_METRICS)
    const savedBottom = clampAiFabTop(9999, plain)
    expect(savedBottom).toBe(plain.maxTop)
    const restored = resolveAiFabTop(savedBottom, bounds)
    expect(restored).toBe(bounds.maxTop)
    expect(restored).not.toBe(bounds.defaultTop)
  })
})
