import type {
  AssistantContext,
  AssistantReference,
  AssistantSuggestedAction,
} from '@/api/assistant'
import { nextTick, ref } from 'vue'
import { assistantApi } from '@/api/assistant'
import { useCustomerService } from './useCustomerService'

export interface AssistantChatMessage {
  role: 'user' | 'assistant'
  content: string
  actions?: AssistantSuggestedAction[]
  references?: AssistantReference[]
}

/** 参考标注渲染兜底：后端先发/小程序未发的部署间隙可能出现旧 string 形态 */
export type ReferenceItem = AssistantReference | string

/** 演示建议问题兜底（会话接口未下发 quickQuestions 时，对齐 1204 演示 s-assistant 的 qrow） */
const FALLBACK_QUICK = ['换季脸紧绷，先补哪个？', '安瓶面膜多久敷一次？', '我的订单到哪了？']

/**
 * 问小芬对话编排（config → session → chat → reset）。
 * 独立对话页与底部抽屉（AssistantSheet）共用；每个组件实例一份状态，
 * 服务端 session TTL + 历史回放保证跨入口/跨页面的会话连续。
 */
export function createAssistantChat() {
  const contextSlug = ref('')
  const context = ref<AssistantContext | null>(null)
  const sessionId = ref('')
  const messages = ref<AssistantChatMessage[]>([])
  const input = ref('')
  const typing = ref(false)
  /** 语音转写可用性（session 建立时后端按平台参数判定）：控制「可按住转文字」文案与 mic 提示图标 */
  const asrAvailable = ref(false)
  const scrollInto = ref('')
  const quickQuestions = ref<string[]>([])
  const { open: openHumanService } = useCustomerService()

  let seq = 0
  /** 会话代际：抽屉关闭重开/重置时作废在途请求，防止旧回复落进新会话 */
  let gen = 0

  function scrollToBottom() {
    scrollInto.value = ''
    nextTick(() => {
      scrollInto.value = `msg-${seq}`
    })
  }

  function pushMessage(msg: AssistantChatMessage) {
    seq += 1
    messages.value.push({ ...msg })
    scrollToBottom()
  }

  async function initSession(expectedGen: number): Promise<void> {
    try {
      const res = await assistantApi.session({
        contextSlug: contextSlug.value || undefined,
      })
      if (expectedGen !== gen) return
      sessionId.value = res.data.sessionId
      context.value = res.data.context
      asrAvailable.value = res.data.asrAvailable === true
      quickQuestions.value = res.data.quickQuestions?.length
        ? res.data.quickQuestions
        : FALLBACK_QUICK
      // 历史回放（TTL 内的重进会话）
      for (const h of res.data.history) {
        seq += 1
        messages.value.push({ role: h.role, content: h.content })
      }
      scrollToBottom()
    } catch {
      // 会话初始化失败不阻断：首轮 chat 会顺路重建
    }
  }

  /**
   * 初始化一轮会话：config 拉欢迎语 → session 建会话/回放历史 → 可选自动发送初始问题。
   * 返回 false 表示助手未开放（调用方决定收起抽屉/返回上一页）。
   */
  async function init(options?: { slug?: string; q?: string }): Promise<boolean> {
    contextSlug.value = options?.slug ?? ''
    const currentGen = ++gen
    seq = 0
    messages.value = []
    context.value = null
    sessionId.value = ''
    input.value = ''
    typing.value = false
    asrAvailable.value = false
    try {
      const res = await assistantApi.config(contextSlug.value || undefined)
      if (currentGen !== gen) return false
      if (!res.data?.enabled) throw new Error('disabled')
      pushMessage({ role: 'assistant', content: res.data.welcome })
    } catch {
      uni.showToast({ title: '助手未开放', icon: 'none' })
      return false
    }
    await initSession(currentGen)
    if (currentGen !== gen) return true
    // 开屏 chips 带初始问题进入：session 建立后自动发送一次
    if (options?.q) await send(options.q)
    return true
  }

  async function send(text?: string) {
    const content = (text ?? input.value).trim()
    if (!content || typing.value) return
    if (!sessionId.value) {
      await initSession(gen)
      if (!sessionId.value) {
        uni.showToast({ title: '会话创建失败，请重试', icon: 'none' })
        return
      }
    }
    const currentGen = gen
    input.value = ''
    pushMessage({ role: 'user', content })
    typing.value = true
    try {
      const res = await assistantApi.chat({
        sessionId: sessionId.value,
        message: content,
        contextSlug: contextSlug.value || undefined,
      })
      if (currentGen !== gen) return
      sessionId.value = res.data.sessionId
      pushMessage({
        role: 'assistant',
        content: res.data.reply,
        actions: res.data.suggestedActions?.length ? res.data.suggestedActions : undefined,
        references: res.data.references?.length ? res.data.references : undefined,
      })
    } catch (error: any) {
      if (currentGen !== gen) return
      console.error('助手请求失败:', error)
      uni.showToast({ title: '回复失败，请稍后再试', icon: 'none' })
    } finally {
      if (currentGen === gen) typing.value = false
      scrollToBottom()
    }
  }

  function refTitle(r: ReferenceItem): string {
    return typeof r === 'string' ? r : r.title
  }

  function refUrl(r: ReferenceItem): string {
    return typeof r === 'string' ? r : r.url
  }

  /** 小程序无 web-view 容器且来源域名不可控，点击复制链接是 v1 的查看方式 */
  function copyReference(r: ReferenceItem) {
    uni.setClipboardData({
      data: refUrl(r),
      success: () => uni.showToast({ title: '链接已复制', icon: 'none' }),
    })
  }

  function runAction(action: AssistantSuggestedAction) {
    switch (action.type) {
      case 'go_product':
        if (action.slug) uni.navigateTo({ url: `/pages/product/detail?slug=${action.slug}` })
        break
      case 'go_order_confirm':
        // 确认页 v1 仅收 slug（单商品直下）；多商品合单由打包单 orderNo 承接（mall 不自动建单）
        if (action.items?.length) {
          if (!uni.getStorageSync('token')) {
            uni.navigateTo({ url: '/pages/login' })
            return
          }
          uni.navigateTo({ url: `/pages/order/confirm/index?slug=${action.items[0].slug}` })
        }
        break
      case 'open_customer_service':
        openHumanService()
        break
    }
  }

  function resetChat() {
    uni.showModal({
      title: '重置对话',
      content: '将清空当前对话轮次，开始新一轮？',
      success: async (res) => {
        if (!res.confirm || !sessionId.value) return
        try {
          await assistantApi.reset({ sessionId: sessionId.value })
        } catch {
          // 重置失败不阻断本地清屏
        }
        gen += 1
        messages.value = []
        seq = 0
        pushMessage({ role: 'assistant', content: '好的，我们重新开始～有什么可以帮您？' })
      },
    })
  }

  return {
    context,
    contextSlug,
    sessionId,
    messages,
    input,
    typing,
    asrAvailable,
    scrollInto,
    quickQuestions,
    init,
    send,
    refTitle,
    refUrl,
    copyReference,
    runAction,
    resetChat,
    openHumanService,
  }
}
