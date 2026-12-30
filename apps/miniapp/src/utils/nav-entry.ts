/**
 * 公共导航左侧入口判定（AppNavBar）：
 * - 页面栈 > 1 层：显示返回箭头；
 * - 栈仅 1 层且当前页不是 tabBar 页（商品卡/新人礼卡/兑券卡冷启动直达）：显示「首页」兜底入口；
 * - 栈仅 1 层且在 tabBar 页：两者都不显示（底部 tabBar 已提供导航）。
 */

/** 底部 tabBar 页面清单（与 pages.config.ts tabBar.list 对齐） */
export const TAB_BAR_PAGES: readonly string[] = [
  'pages/index',
  'pages/service/hub',
  'pages/mall/index',
  'pages/article/index',
  'pages/profile/index',
]

export const HOME_PAGE_URL = '/pages/index'

export type NavEntry = 'back' | 'home' | 'none'

export interface HomeNavApi {
  switchTab: (options: { url: string; fail?: () => void }) => void
  reLaunch: (options: { url: string }) => void
}

/** 页面 route 归一化：去掉前导斜杠与查询串（H5/mp-weixin 两种写法都兼容） */
function normalizeRoute(route: string): string {
  return route.replace(/^\/+/, '').split('?')[0]
}

export function isTabBarPage(route: string): boolean {
  return TAB_BAR_PAGES.includes(normalizeRoute(route))
}

export function resolveNavEntry(stackDepth: number, route?: string): NavEntry {
  if (stackDepth > 1) return 'back'
  return isTabBarPage(route ?? '') ? 'none' : 'home'
}

/** 回首页：优先 switchTab（tabBar 页不叠栈），失败（如 H5 无 tabBar）时 reLaunch 兜底 */
export function navigateHome(uniApi: HomeNavApi = uni): void {
  uniApi.switchTab({
    url: HOME_PAGE_URL,
    fail: () => uniApi.reLaunch({ url: HOME_PAGE_URL }),
  })
}
