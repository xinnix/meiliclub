import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HOME_PAGE_URL,
  isTabBarPage,
  navigateHome,
  resolveNavEntry,
  TAB_BAR_PAGES,
} from './nav-entry'

describe('isTabBarPage', () => {
  it('识别 pages.config.ts 的 5 个 tabBar 页（兼容前导斜杠与查询串）', () => {
    expect(TAB_BAR_PAGES).toEqual([
      'pages/index',
      'pages/service/hub',
      'pages/mall/index',
      'pages/article/index',
      'pages/profile/index',
    ])
    for (const route of TAB_BAR_PAGES) {
      expect(isTabBarPage(route)).toBe(true)
      expect(isTabBarPage(`/${route}?from=share`)).toBe(true)
    }
    expect(isTabBarPage('pages/product/detail')).toBe(false)
    expect(isTabBarPage('pages/welcome-gift/index?source=welcome&packId=1')).toBe(false)
  })
})

describe('resolveNavEntry（AppNavBar 左侧入口）', () => {
  it('栈=1 的非 tabBar 页（卡片冷启动直达）显示首页兜底入口', () => {
    expect(resolveNavEntry(1, 'pages/product/detail')).toBe('home')
    expect(resolveNavEntry(1, 'pages/welcome-gift/index')).toBe('home')
    expect(resolveNavEntry(1, 'pages/coupon/redeem')).toBe('home')
    expect(resolveNavEntry(1, '/pages/order/list')).toBe('home')
  })

  it('栈>1 时显示返回，不显示首页（无论是否 tabBar 页）', () => {
    expect(resolveNavEntry(2, 'pages/product/detail')).toBe('back')
    expect(resolveNavEntry(3, 'pages/order/detail')).toBe('back')
    expect(resolveNavEntry(2, 'pages/index')).toBe('back')
  })

  it('栈=1 的 tabBar 页两者都不显示', () => {
    for (const route of TAB_BAR_PAGES) {
      expect(resolveNavEntry(1, route)).toBe('none')
    }
  })

  it('route 缺失时按非 tabBar 页处理，返回首页入口', () => {
    expect(resolveNavEntry(1, undefined)).toBe('home')
    expect(resolveNavEntry(1, '')).toBe('home')
  })
})

describe('navigateHome', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('优先 switchTab 到首页', () => {
    const uniMock = { switchTab: vi.fn(), reLaunch: vi.fn() }
    vi.stubGlobal('uni', uniMock)
    navigateHome()
    expect(uniMock.switchTab).toHaveBeenCalledWith(
      expect.objectContaining({ url: HOME_PAGE_URL, fail: expect.any(Function) }),
    )
    expect(uniMock.reLaunch).not.toHaveBeenCalled()
  })

  it('switchTab 失败时 reLaunch 到首页兜底', () => {
    const uniMock = {
      switchTab: vi.fn((options: { fail?: () => void }) => options.fail?.()),
      reLaunch: vi.fn(),
    }
    vi.stubGlobal('uni', uniMock)
    navigateHome()
    expect(uniMock.switchTab).toHaveBeenCalledTimes(1)
    expect(uniMock.reLaunch).toHaveBeenCalledWith({ url: HOME_PAGE_URL })
  })
})
