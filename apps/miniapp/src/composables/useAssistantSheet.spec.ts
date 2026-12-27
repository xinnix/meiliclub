import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

/**
 * 问小芬面板 tabBar 显隐回归：
 * 首页悬浮球打开面板 → 商品推荐卡 → 商品详情 → 返回首页，tabBar 必须仍在。
 * 根因：AiChatPanel.onAction 先 close() 再立刻 navigateTo；若 tabBar 恢复用默认异步 watcher，
 * showTabBar 会在栈顶已切到非 tabBar 页（商品详情）后才执行（H5 返回 not TabBar page /
 * mp-weixin 走 fail），tabBar 保持隐藏，返回首页后不再出现。
 * 这里按 H5 setTabBar 口径（仅栈顶页是 tabBar 页时生效）模拟页面栈。
 */

const mock = vi.hoisted(() => {
  const m: any = {
    topRoute: '/pages/index',
    tabBarShown: true,
    interceptors: {} as Record<string, (args?: { url?: string }) => void>,
    getStorageSync: vi.fn(() => ''),
    setStorageSync: vi.fn(),
    showToast: vi.fn(),
    showModal: vi.fn(),
    setClipboardData: vi.fn(),
    navigateTo: vi.fn(),
  }
  m.hideTabBar = vi.fn((opts?: { fail?: (err: any) => void }) => {
    if (m.topRoute !== '/pages/index') {
      opts?.fail?.({ errMsg: 'hideTabBar:fail not TabBar page' })
      return
    }
    m.tabBarShown = false
  })
  m.showTabBar = vi.fn((opts?: { fail?: (err: any) => void }) => {
    if (m.topRoute !== '/pages/index') {
      opts?.fail?.({ errMsg: 'showTabBar:fail not TabBar page' })
      return
    }
    m.tabBarShown = true
  })
  m.addInterceptor = vi.fn(
    (method: string, options: { invoke?: (args?: { url?: string }) => void }) => {
      if (options?.invoke) m.interceptors[method] = options.invoke
    },
  )
  return m
})

vi.mock('@/api/assistant', () => ({
  assistantApi: {
    config: vi.fn(async () => ({
      data: { enabled: true, welcome: '你好，我是小芬', quickQuestions: [] },
    })),
    session: vi.fn(async () => ({
      data: {
        sessionId: 'srv-1',
        context: null,
        quickQuestions: [],
        history: [],
        asrAvailable: false,
      },
    })),
    chat: vi.fn(),
    reset: vi.fn(),
    asrTranscript: vi.fn(),
  },
}))

let useAssistantChat: typeof import('./useAssistantChat').useAssistantChat
let openAssistantSheet: typeof import('./useAssistantSheet').openAssistantSheet
let closeAssistantSheet: typeof import('./useAssistantSheet').closeAssistantSheet

beforeAll(async () => {
  vi.stubGlobal('uni', mock)
  const chatModule = await import('./useAssistantChat')
  const sheetModule = await import('./useAssistantSheet')
  useAssistantChat = chatModule.useAssistantChat
  openAssistantSheet = sheetModule.openAssistantSheet
  closeAssistantSheet = sheetModule.closeAssistantSheet
})

beforeEach(() => {
  useAssistantChat().__resetForTest()
  mock.topRoute = '/pages/index'
  mock.tabBarShown = true
  vi.clearAllMocks()
})

describe('问小芬面板与原生 tabBar 显隐', () => {
  it('打开面板隐藏 tabBar，关闭面板同步恢复', () => {
    openAssistantSheet()
    expect(mock.hideTabBar).toHaveBeenCalledTimes(1)
    expect(mock.tabBarShown).toBe(false)

    closeAssistantSheet()
    expect(mock.showTabBar).toHaveBeenCalledTimes(1)
    expect(mock.tabBarShown).toBe(true)
  })

  it('点击商品推荐卡（先 close 再 navigateTo 商品详情）后返回首页 tabBar 仍显示', async () => {
    openAssistantSheet()
    expect(mock.tabBarShown).toBe(false)

    // 模拟 AiChatPanel.onAction：先关闭面板，再同一 tick navigateTo 商品详情
    closeAssistantSheet()
    // showTabBar 必须在页面栈顶切走之前同步执行，否则非 tabBar 页会被拒
    expect(mock.showTabBar).toHaveBeenCalledTimes(1)
    mock.topRoute = '/pages/product/detail'

    await nextTick()
    // 返回首页：先前已恢复，tabBar 不再缺失
    mock.topRoute = '/pages/index'
    expect(mock.tabBarShown).toBe(true)
  })

  it('面板打开时经导航拦截器跳转：跳转前收起面板并恢复 tabBar', async () => {
    openAssistantSheet()
    expect(mock.tabBarShown).toBe(false)

    mock.interceptors.navigateTo?.({ url: '/pages/product/detail?slug=demo' })
    expect(mock.showTabBar).toHaveBeenCalled()
    expect(mock.tabBarShown).toBe(true)

    mock.topRoute = '/pages/product/detail'
    await nextTick()
    mock.topRoute = '/pages/index'
    expect(mock.tabBarShown).toBe(true)
  })
})
