import { ref, watch } from 'vue'
import { normalizeRoutePath } from '@/utils/ai-chat-helpers'
import { useAssistantChat } from './useAssistantChat'

/**
 * 问小芬面板的全局入口与路由感知（模块级单例）：
 * - openAssistantSheet({ q, slug })：悬浮球 / 客服页 / 任意页面拉起同一个半屏对话面板；
 * - 主导航跳转前收起面板（layout 常驻实例不会因跳页重置，避免残留旧页上下文空壳）；
 * - 维护 currentRoute 供悬浮球在独立对话页 / 登录页自动隐藏；识别商品详情页 slug 作为对话上下文。
 */
const chat = useAssistantChat()
const sheetOpen = chat.visible
export const currentRoute = ref('')

export function openAssistantSheet(options?: { q?: string; slug?: string }) {
  void chat.openWithIntent({ q: options?.q, slug: options?.slug })
}

export function closeAssistantSheet() {
  chat.close()
}

/** 从页面栈顶同步当前路由（无页面栈时保持原值） */
export function syncCurrentRoute() {
  try {
    const pages = getCurrentPages()
    const top = pages[pages.length - 1] as any
    const route: string = top?.route ?? top?.__route__ ?? ''
    if (route) currentRoute.value = normalizeRoutePath(route)
  } catch {
    // 取不到页面栈则保持原值
  }
}

/** 取当前页面栈顶商品详情页 slug（非商品页返回 undefined） */
export function getCurrentProductSlug(): string | undefined {
  try {
    const pages = getCurrentPages()
    const top = pages[pages.length - 1] as any
    const route: string = top?.route ?? top?.__route__ ?? ''
    if (!normalizeRoutePath(route).startsWith('/pages/product/detail')) return undefined
    const opts = top?.$page?.options ?? top?.options ?? {}
    return opts.slug ? String(opts.slug) : undefined
  } catch {
    return undefined
  }
}

function scheduleRouteSync() {
  setTimeout(syncCurrentRoute, 0)
}

// 面板开合同步显隐原生 tabBar：必须 flush: 'sync'。动作卡点击会先 close() 再立刻 navigateTo，
// 若用默认异步 watcher，showTabBar 会等页面栈顶切到非 tabBar 页（商品详情）后才执行，
// H5 返回 not TabBar page / mp-weixin fail，tabBar 保持隐藏，返回首页后不再显示。
watch(
  sheetOpen,
  (open) => {
    if (open) uni.hideTabBar({ fail: () => {} })
    else uni.showTabBar({ fail: () => {} })
  },
  { flush: 'sync' },
)

// 页面跳转前收起面板 + 同步路由；模块随 layout 首次 import 时注册一次，全局生效
for (const method of [
  'navigateTo',
  'redirectTo',
  'reLaunch',
  'switchTab',
  'navigateBack',
] as const) {
  uni.addInterceptor(method, {
    invoke(args?: { url?: string }) {
      if (sheetOpen.value) closeAssistantSheet()
      if (args?.url) {
        currentRoute.value = normalizeRoutePath(String(args.url))
      } else {
        scheduleRouteSync()
      }
    },
  })
}

// H5 浏览器前进/后退与手动改 hash 不经过 uni 导航拦截器，补监听兜底
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', syncCurrentRoute)
  window.addEventListener('popstate', syncCurrentRoute)
}
