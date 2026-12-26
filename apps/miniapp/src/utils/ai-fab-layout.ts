import { normalizeRoutePath } from '@/utils/ai-chat-helpers'

/**
 * 小芬悬浮球纵向边界纯计算（H5 / mp-weixin 同口径，可在 Vitest 单测直接验证）：
 * - 关键事实：`uni.getSystemInfoSync().windowHeight` 在 tabBar 页已扣除原生 tabBar
 *   （H5 实测首页 windowHeight=794 / screenHeight=844 / windowBottom=50，普通页 windowHeight=844；
 *   mp-weixin 的「可使用窗口高度」同样不含原生 tabBar），因此底部上限直接按 windowHeight 计算，
 *   不再重复扣 tabBar 高度，只在窗口可用区底部留一小段间隙；
 * - 非 tabBar 页需额外避让 safe-area-inset-bottom（尤其 iPhone 底部横条），tabBar 页已由 tabBar 覆盖；
 * - 顶部仍按状态栏 + 导航区留白；默认位置贴近底部但略高于底部操作栏（商品/购物车页约 64px 固定栏）。
 */

/** 顶部额外安全留白（状态栏高度之外，避开自定义导航栏内容） */
export const AI_FAB_TOP_SAFE_EXTRA = 56
/** 状态栏高度缺失时的兜底值（与旧实现一致） */
export const AI_FAB_TOP_FALLBACK = 20
/** 落底时与可用窗口/安全区底部的间隙（px）：错开一点，不贴死也不留大块禁区 */
export const AI_FAB_BOTTOM_GAP = 8
/** 默认位置相对底部上限再向上偏移（px）：避开商品/购物车页约 64px 的底部操作栏 */
export const AI_FAB_DEFAULT_BOTTOM_OFFSET = 80

/** tabBar 页路由（与 pages.config.ts tabBar.list 对齐；这类页面 windowHeight 已扣除 tabBar） */
const TAB_BAR_ROUTES = [
  '/pages/index',
  '/pages/service/hub',
  '/pages/mall/index',
  '/pages/article/index',
  '/pages/profile/index',
]

export function isAiTabBarRoute(path?: string | null): boolean {
  const normalized = normalizeRoutePath(path).replace(/\/+$/, '')
  if (!normalized) return false
  return TAB_BAR_ROUTES.includes(normalized)
}

export interface AiFabMetrics {
  windowWidth?: number
  /** 可使用窗口高度（tabBar 页已扣除原生 tabBar） */
  windowHeight: number
  statusBarHeight?: number
  /** 底部安全区高度（非 tabBar 页避让用） */
  safeAreaBottom?: number
  isTabBarPage?: boolean
  fabHeight: number
}

export interface AiFabBounds {
  minTop: number
  maxTop: number
  defaultTop: number
}

/** 计算悬浮球纵向可拖动范围 [minTop, maxTop] 与默认 top */
export function computeAiFabBounds(metrics: AiFabMetrics): AiFabBounds {
  const statusBar = Math.max(0, metrics.statusBarHeight || AI_FAB_TOP_FALLBACK)
  const minTop = Math.round(statusBar + AI_FAB_TOP_SAFE_EXTRA)
  const safeBottom = metrics.isTabBarPage ? 0 : Math.max(0, metrics.safeAreaBottom || 0)
  const maxTop = Math.max(
    minTop,
    Math.round(metrics.windowHeight - metrics.fabHeight - AI_FAB_BOTTOM_GAP - safeBottom),
  )
  const defaultTop = clampAiFabTop(maxTop - AI_FAB_DEFAULT_BOTTOM_OFFSET, { minTop, maxTop })
  return { minTop, maxTop, defaultTop }
}

/** 将 top 收敛到当前可用范围（拖动中 / 松手落地 / 路由切换重算后共用） */
export function clampAiFabTop(
  value: number,
  bounds: Pick<AiFabBounds, 'minTop' | 'maxTop'>,
): number {
  return Math.max(bounds.minTop, Math.min(bounds.maxTop, Math.round(value)))
}

/** 恢复记忆位置：有合法记录则只做越界收敛（不弹回默认），否则落到默认位置 */
export function resolveAiFabTop(storedTop: number | null | undefined, bounds: AiFabBounds): number {
  if (typeof storedTop !== 'number' || !Number.isFinite(storedTop)) return bounds.defaultTop
  return clampAiFabTop(storedTop, bounds)
}
