import type {
  AssistantChatResult,
  AssistantContext,
  AssistantReference,
  AssistantSuggestedAction,
} from '@/api/assistant'
import { computed, nextTick, ref } from 'vue'
import { assistantApi } from '@/api/assistant'
import {
  buildSessionTitle,
  DEFAULT_ASSISTANT_QUICK_QUESTIONS,
  fillWelcomeSuggestions,
  groupSessionsByTime,
} from '@/utils/ai-chat-helpers'
import { useCustomerService } from './useCustomerService'

/**
 * 问小芬会话编排（模块级单例 store，无 Pinia 依赖；悬浮球面板 / 兼容抽屉 / 独立全屏页共用）：
 * - 本地持久化多会话（按登录账号 / 匿名身份命名空间隔离，最多 20 条，首条用户消息前 18 字作标题）；
 * - 服务端沿用用户端同步接口（config → session → chat → reset），reuse session TTL / 历史回放 / x-anon-id；
 * - 同步回复到达后以打字机逐步展示（透明降级适配，无 SSE），支持停止生成 / 重新生成 / 复制；
 * - 代际号 gen 防竞态：切会话 / 新建 / 停止 / 重置时作废在途请求与打字机定时器。
 */

export const MAX_ASSISTANT_SESSIONS = 20
const SESSION_STORAGE_PREFIX = 'assistant_chat_sessions_v1:'
const FAB_POS_STORAGE_KEY = 'assistantFabPos'
const DEFAULT_WELCOME = '你好，我是小芬，商品、订单、积分的事都可以问我～'
/** 会话接口未下发 quickQuestions 时的兜底（对齐原底部抽屉演示问题） */
const FALLBACK_QUICK = DEFAULT_ASSISTANT_QUICK_QUESTIONS
/** 打字机节奏：24ms/帧，总时长 400~2400ms 按字数自适应 */
const TYPE_INTERVAL_MS = 24

export interface AssistantChatMessage {
  id: number
  role: 'user' | 'assistant'
  content: string
  actions?: AssistantSuggestedAction[]
  references?: AssistantReference[]
  /** 等待首包 / 思考中 */
  typing?: boolean
  /** 打字机展示中 */
  streaming?: boolean
  stopped?: boolean
  isError?: boolean
}

export interface AssistantChatSession {
  id: string
  serverSessionId: string
  title: string
  createdAt: number
  updatedAt: number
  contextSlug: string
  context: AssistantContext | null
  messages: AssistantChatMessage[]
}

export interface AssistantFabPosition {
  side: 'left' | 'right'
  topPx: number
}

interface AssistantConfigState {
  enabled: boolean
  welcome: string
  quickQuestions: string[]
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof uni === 'undefined' || typeof uni.getStorageSync !== 'function') return fallback
    const raw = uni.getStorageSync(key)
    if (raw === '' || raw === undefined || raw === null) return fallback
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw) as T
      } catch {
        return fallback
      }
    }
    return raw as T
  } catch {
    return fallback
  }
}

function writeStorage(key: string, value: unknown) {
  try {
    if (typeof uni !== 'undefined' && typeof uni.setStorageSync === 'function') {
      uni.setStorageSync(key, value)
    }
  } catch {
    // 存储配额不足或环境不可用时静默降级为纯内存
  }
}

/** 落盘前剥离瞬态字段（避免下次打开出现卡住的「正在思考」）并裁剪到 20 条 */
export function sanitizeSessionsForStorage(list: AssistantChatSession[]): AssistantChatSession[] {
  return list.slice(0, MAX_ASSISTANT_SESSIONS).map((s) => ({
    id: s.id,
    serverSessionId: s.serverSessionId,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    contextSlug: s.contextSlug,
    context: s.context,
    messages: s.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      actions: m.actions,
      references: m.references,
      stopped: m.stopped,
      isError: m.isError,
    })),
  }))
}

function currentNamespace(): string {
  try {
    if (typeof uni === 'undefined' || typeof uni.getStorageSync !== 'function') return 'anon'
    const token = uni.getStorageSync('token')
    const info = uni.getStorageSync('userInfo')
    if (token && info && typeof info === 'object' && info.id) return `user:${info.id}`
  } catch {
    // 读取失败按匿名身份隔离
  }
  return 'anon'
}

// ── 模块级单例状态 ──
const visible = ref(false)
const mode = ref<'half' | 'full'>('half')
const drawerOpen = ref(false)
const input = ref('')
const inputFocus = ref(false)
const sending = ref(false)
const asrAvailable = ref(false)
const quickQuestions = ref<string[]>([])
const context = ref<AssistantContext | null>(null)
const welcome = ref(DEFAULT_WELCOME)
const sessions = ref<AssistantChatSession[]>([])
const activeSessionId = ref('')
const anchorId = ref('chat-bottom')
const fabPos = ref<AssistantFabPosition | null>(null)
const config = ref<AssistantConfigState | null>(null)

let loadedNamespace = ''
let bootstrappedFor = ''
let msgSeq = Date.now()
let gen = 0
let revealTimer: ReturnType<typeof setInterval> | null = null
let bootstrapInFlight: Promise<boolean> | null = null

const { open: openHumanService } = useCustomerService()

function storageKeyOf(ns: string) {
  return `${SESSION_STORAGE_PREFIX}${ns}`
}

function stopReveal() {
  if (revealTimer) {
    clearInterval(revealTimer)
    revealTimer = null
  }
}

function persistSessions() {
  if (!loadedNamespace) return
  writeStorage(storageKeyOf(loadedNamespace), sanitizeSessionsForStorage(sessions.value))
}

function nextMsgId() {
  msgSeq += 1
  return msgSeq
}

function scrollToBottom() {
  anchorId.value = ''
  nextTick(() => {
    anchorId.value = 'chat-bottom'
  })
}

function hasUserMessages(session: AssistantChatSession): boolean {
  return session.messages.some((m) => m.role === 'user')
}

function welcomeMessage(): AssistantChatMessage {
  return { id: nextMsgId(), role: 'assistant', content: welcome.value }
}

function newSessionRecord(options?: {
  title?: string
  contextSlug?: string
  context?: AssistantContext | null
  serverSessionId?: string
  messages?: AssistantChatMessage[]
}): AssistantChatSession {
  const now = Date.now()
  return {
    id: `s_${now}_${Math.random().toString(36).slice(2, 7)}`,
    serverSessionId: options?.serverSessionId ?? '',
    title: options?.title || '新对话',
    createdAt: now,
    updatedAt: now,
    contextSlug: options?.contextSlug ?? '',
    context: options?.context ?? null,
    // 新会话不预置欢迎气泡：画布展示空态欢迎页，发出首条消息后收起
    messages: options?.messages ?? [],
  }
}

function trimSessions() {
  if (sessions.value.length > MAX_ASSISTANT_SESSIONS) {
    sessions.value.splice(MAX_ASSISTANT_SESSIONS)
  }
}

function moveToTop(session: AssistantChatSession) {
  const idx = sessions.value.findIndex((s) => s.id === session.id)
  if (idx > 0) {
    sessions.value.splice(idx, 1)
    sessions.value.unshift(session)
  }
}

/** 同步当前命名空间：账号切换时中止在途请求并加载对应本地会话集合 */
function ensureNamespace(force = false) {
  const target = currentNamespace()
  if (!force && loadedNamespace === target) return
  if (loadedNamespace && loadedNamespace !== target) {
    gen += 1
    stopReveal()
    sending.value = false
    drawerOpen.value = false
    context.value = null
  }
  loadedNamespace = target
  const stored = readStorage<AssistantChatSession[]>(storageKeyOf(target), [])
  const valid = Array.isArray(stored)
    ? stored
        .filter(
          (s) =>
            s &&
            typeof s.id === 'string' &&
            Array.isArray(s.messages) &&
            typeof s.updatedAt === 'number',
        )
        .map((s) => ({
          ...s,
          serverSessionId: s.serverSessionId || '',
          title: s.title || '新对话',
          createdAt: s.createdAt || s.updatedAt,
          contextSlug: s.contextSlug || '',
          context: s.context ?? null,
          messages: s.messages.map((m) => ({
            ...m,
            id: typeof m.id === 'number' ? m.id : nextMsgId(),
          })),
        }))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, MAX_ASSISTANT_SESSIONS)
    : []
  sessions.value = valid
  activeSessionId.value = valid[0]?.id || ''
  context.value = valid[0]?.context ?? null
  let maxId = msgSeq
  for (const s of valid) {
    for (const m of s.messages) {
      if (typeof m.id === 'number' && m.id > maxId) maxId = m.id
    }
  }
  msgSeq = maxId
}

const activeSession = computed<AssistantChatSession | null>(() => {
  if (!activeSessionId.value) return null
  return sessions.value.find((s) => s.id === activeSessionId.value) || null
})

const messages = computed<AssistantChatMessage[]>(() => activeSession.value?.messages || [])
const groupedSessions = computed(() => groupSessionsByTime(sessions.value))
const contextSlug = computed(() => activeSession.value?.contextSlug || '')
/** 空态欢迎页 3 条推荐提问：接口 quickQuestions 优先，不足用默认问题补齐 */
const welcomeSuggestions = computed(() =>
  fillWelcomeSuggestions(quickQuestions.value, FALLBACK_QUICK, 3),
)

// 初始化即加载当前命名空间（浏览器/小程序环境可用时）
ensureNamespace(true)

function loadFabPos() {
  const stored = readStorage<AssistantFabPosition | null>(FAB_POS_STORAGE_KEY, null)
  if (
    stored &&
    (stored.side === 'left' || stored.side === 'right') &&
    typeof stored.topPx === 'number'
  ) {
    fabPos.value = stored
  } else {
    fabPos.value = null
  }
}
loadFabPos()

function saveFabPos(pos: AssistantFabPosition) {
  fabPos.value = pos
  writeStorage(FAB_POS_STORAGE_KEY, pos)
}

async function loadConfig(): Promise<boolean> {
  if (config.value) return config.value.enabled
  try {
    const res = await assistantApi.config()
    if (!res.data?.enabled) throw new Error('disabled')
    config.value = res.data
    welcome.value = res.data.welcome || DEFAULT_WELCOME
    if (res.data.quickQuestions?.length) quickQuestions.value = res.data.quickQuestions
    return true
  } catch {
    uni.showToast({ title: '助手未开放', icon: 'none' })
    return false
  }
}

/** 调 session 接口：建立/续用服务端会话（匿名 x-anon-id 由 API 层自动带），回填元数据 */
async function ensureServerSession(contextSlugArg?: string): Promise<{
  sessionId: string
  context: AssistantContext | null
  asrAvailable: boolean
  quickQuestions: string[]
  history: { role: 'user' | 'assistant'; content: string }[]
} | null> {
  let target = activeSession.value
  try {
    const res = await assistantApi.session({ contextSlug: contextSlugArg })
    const data = res.data
    asrAvailable.value = data.asrAvailable === true
    if (data.quickQuestions?.length) {
      quickQuestions.value = data.quickQuestions
    } else if (!quickQuestions.value.length) {
      quickQuestions.value = config.value?.quickQuestions?.length
        ? config.value.quickQuestions
        : FALLBACK_QUICK
    }
    if (contextSlugArg) {
      // 商品上下文：明确以接口返回的上下文为准
      if (!target) target = activeSession.value
      if (target) {
        target.serverSessionId = data.sessionId
        target.contextSlug = contextSlugArg
        target.context = data.context ?? null
      }
      context.value = data.context ?? null
    } else if (target) {
      target.serverSessionId = data.sessionId
      if (target.contextSlug) target.context = data.context ?? target.context
    }
    if (!target) context.value = data.context ?? null
    return {
      sessionId: data.sessionId,
      context: data.context ?? null,
      asrAvailable: data.asrAvailable === true,
      quickQuestions: data.quickQuestions || [],
      history: data.history || [],
    }
  } catch {
    return null
  }
}

/** 首次进入 / 无本地会话：用服务端历史回放或欢迎语建档 */
async function bootstrap() {
  ensureNamespace()
  const ok = await loadConfig()
  if (!ok) {
    close()
    throw new Error('disabled')
  }
  const data = await ensureServerSession()
  if (sessions.value.length === 0) {
    if (data?.history?.length) {
      const firstUser = data.history.find((h) => h.role === 'user')
      const session = newSessionRecord({
        title: firstUser ? buildSessionTitle(firstUser.content) : '新对话',
        contextSlug: data.context?.slug ?? '',
        context: data.context ?? null,
        serverSessionId: data.sessionId,
        messages: [
          welcomeMessage(),
          ...data.history.map((h) => ({ id: nextMsgId(), role: h.role, content: h.content })),
        ],
      })
      sessions.value = [session]
      activeSessionId.value = session.id
      context.value = session.context
      persistSessions()
    } else {
      const session = newSessionRecord({ serverSessionId: data?.sessionId ?? '' })
      sessions.value = [session]
      activeSessionId.value = session.id
      context.value = null
      persistSessions()
    }
  } else if (activeSession.value) {
    context.value = activeSession.value.context
  }
  scrollToBottom()
}

/** 幂等 bootstrap（同一命名空间只跑一次；失败后可重试） */
async function ensureBootstrapped(): Promise<boolean> {
  ensureNamespace()
  if (bootstrappedFor === loadedNamespace && config.value && sessions.value.length > 0) return true
  if (bootstrapInFlight) return bootstrapInFlight
  const inFlight = bootstrap()
    .then(() => {
      bootstrappedFor = loadedNamespace
      return true
    })
    .catch(() => {
      bootstrappedFor = ''
      return false
    })
    .finally(() => {
      if (bootstrapInFlight === inFlight) bootstrapInFlight = null
    })
  bootstrapInFlight = inFlight
  return inFlight
}

function stopInFlight() {
  gen += 1
  stopReveal()
  sending.value = false
}

/** 新建空白对话（默认复用空会话展示欢迎空态，避免历史列表堆积「新对话」） */
function createSession(options?: { contextSlug?: string }) {
  ensureNamespace()
  stopInFlight()
  const current = activeSession.value
  if (current && !hasUserMessages(current)) {
    current.contextSlug = options?.contextSlug ?? ''
    current.context = null
    current.serverSessionId = current.serverSessionId || ''
    activeSessionId.value = current.id
    drawerOpen.value = false
    input.value = ''
    context.value = null
    persistSessions()
    return current
  }
  const session = newSessionRecord({ contextSlug: options?.contextSlug })
  sessions.value.unshift(session)
  trimSessions()
  activeSessionId.value = session.id
  drawerOpen.value = false
  input.value = ''
  context.value = null
  persistSessions()
  return session
}

function switchSession(id: string) {
  ensureNamespace()
  if (id === activeSessionId.value) {
    drawerOpen.value = false
    return
  }
  if (sending.value) stopGeneration()
  else stopInFlight()
  const target = sessions.value.find((s) => s.id === id)
  if (!target) return
  activeSessionId.value = target.id
  context.value = target.context
  drawerOpen.value = false
  input.value = ''
  scrollToBottom()
}

function deleteSession(id: string) {
  ensureNamespace()
  const isCurrent = activeSessionId.value === id
  if (isCurrent && sending.value) stopGeneration()
  sessions.value = sessions.value.filter((s) => s.id !== id)
  if (isCurrent) {
    const next = sessions.value[0]
    activeSessionId.value = next?.id || ''
    context.value = next?.context ?? null
    if (!next) createSession()
  }
  persistSessions()
}

function open(targetMode?: 'half' | 'full') {
  ensureNamespace()
  if (targetMode) mode.value = targetMode
  visible.value = true
  if (targetMode === 'half') drawerOpen.value = false
  scrollToBottom()
  void ensureBootstrapped()
}

function close() {
  visible.value = false
  drawerOpen.value = false
}

function setMode(target: 'half' | 'full') {
  mode.value = target
  if (target === 'half') drawerOpen.value = false
  scrollToBottom()
}

function toggleDrawer(val?: boolean) {
  drawerOpen.value = typeof val === 'boolean' ? val : !drawerOpen.value
}

function toggleMessageTools() {
  // 用户端同步接口无工具事件，保留占位以对齐面板接口（不参与渲染）
}

/** 启动打字体展示（回复已完整返回，透明降级模拟流式） */
function revealReply(
  session: AssistantChatSession,
  message: AssistantChatMessage,
  fullText: string,
  myGen: number,
) {
  const total = fullText.length
  message.typing = false
  if (total === 0) {
    message.streaming = false
    message.content = '这次没能查完，请缩小问题再试'
    message.isError = true
    sending.value = false
    session.updatedAt = Date.now()
    persistSessions()
    scrollToBottom()
    return
  }
  message.streaming = true
  message.content = ''
  const duration = Math.min(2400, Math.max(400, total * 14))
  const ticks = Math.max(1, Math.round(duration / TYPE_INTERVAL_MS))
  const step = Math.max(1, Math.ceil(total / ticks))
  let shown = 0
  stopReveal()
  scrollToBottom()
  revealTimer = setInterval(() => {
    if (myGen !== gen) {
      stopReveal()
      return
    }
    shown = Math.min(total, shown + step)
    message.content = fullText.slice(0, shown)
    scrollToBottom()
    if (shown >= total) {
      stopReveal()
      message.streaming = false
      sending.value = false
      session.updatedAt = Date.now()
      persistSessions()
      scrollToBottom()
    }
  }, TYPE_INTERVAL_MS)
}

function ensureActiveSession(question: string): AssistantChatSession {
  const now = Date.now()
  let session = activeSession.value
  if (!session) {
    session = newSessionRecord({ title: buildSessionTitle(question) })
    sessions.value.unshift(session)
    trimSessions()
    activeSessionId.value = session.id
  } else if (!hasUserMessages(session) || session.title === '新对话') {
    session.title = buildSessionTitle(question)
    session.updatedAt = now
    moveToTop(session)
  } else {
    session.updatedAt = now
    moveToTop(session)
  }
  return session
}

/** 发送一条消息（同步 /assistant/chat + 打字机展示；支持「重新生成」复用最后一条用户消息） */
async function send(text?: string, options?: { reuseLastUser?: boolean }) {
  ensureNamespace()
  const question = (text ?? input.value).trim()
  if (!question || sending.value) return
  if (text === undefined) input.value = ''

  if (!config.value) {
    const ok = await loadConfig()
    if (!ok) return
  }

  const session = ensureActiveSession(question)
  if (!session.serverSessionId) {
    const meta = await ensureServerSession(session.contextSlug || undefined)
    if (!meta) {
      uni.showToast({ title: '会话创建失败，请重试', icon: 'none' })
      return
    }
  }
  const currentSlug = session.contextSlug || undefined
  if (!options?.reuseLastUser) {
    session.messages.push({ id: nextMsgId(), role: 'user', content: question })
  }
  session.messages.push({
    id: nextMsgId(),
    role: 'assistant',
    content: '',
    typing: true,
    streaming: true,
  })
  const assistant = session.messages[session.messages.length - 1]
  session.updatedAt = Date.now()
  persistSessions()

  const myGen = ++gen
  sending.value = true
  scrollToBottom()

  let res: AssistantChatResult
  try {
    const response = await assistantApi.chat({
      sessionId: session.serverSessionId,
      message: question,
      contextSlug: currentSlug,
    })
    res = response.data
  } catch (error: any) {
    if (myGen !== gen) return
    console.error('助手请求失败:', error)
    assistant.typing = false
    assistant.streaming = false
    assistant.content = '回复失败，请稍后再试'
    assistant.isError = true
    sending.value = false
    session.updatedAt = Date.now()
    persistSessions()
    uni.showToast({ title: '回复失败，请稍后再试', icon: 'none' })
    scrollToBottom()
    return
  }
  if (myGen !== gen) return
  if (res.sessionId) session.serverSessionId = res.sessionId
  if (res.context) {
    session.context = res.context
    if (session.id === activeSessionId.value) context.value = res.context
  }
  if (res.quickQuestions?.length) quickQuestions.value = res.quickQuestions
  if (res.suggestedActions?.length) assistant.actions = res.suggestedActions
  if (res.references?.length) assistant.references = res.references
  revealReply(session, assistant, res.reply || '', myGen)
}

/** 停止生成：中止在途请求 / 打字机并保留已展示内容 */
function stopGeneration() {
  if (!sending.value) return
  gen += 1
  stopReveal()
  sending.value = false
  const session = activeSession.value
  const last = session?.messages[session.messages.length - 1]
  if (last && last.role === 'assistant') {
    last.typing = false
    last.streaming = false
    last.stopped = true
  }
  if (session) session.updatedAt = Date.now()
  persistSessions()
  scrollToBottom()
}

/** 重新生成 / 出错重试：删掉该助手消息及之后的尾部，复用最近一条用户消息重发 */
function retryMessage(assistantMsgId: number) {
  ensureNamespace()
  if (sending.value) return
  const session = activeSession.value
  if (!session) return
  const idx = session.messages.findIndex((m) => m.id === assistantMsgId)
  if (idx < 0) return
  let userIdx = -1
  for (let i = idx - 1; i >= 0; i--) {
    if (session.messages[i].role === 'user') {
      userIdx = i
      break
    }
  }
  if (userIdx < 0) return
  const question = session.messages[userIdx].content
  session.messages.splice(userIdx + 1)
  persistSessions()
  void send(question, { reuseLastUser: true })
}

function refTitle(r: AssistantReference | string): string {
  return typeof r === 'string' ? r : r.title
}

function refUrl(r: AssistantReference | string): string {
  return typeof r === 'string' ? r : r.url
}

/** 小程序无 web-view 容器且来源域名不可控，点击复制链接是 v1 的查看方式 */
function copyReference(r: AssistantReference | string) {
  uni.setClipboardData({
    data: refUrl(r),
    success: () => uni.showToast({ title: '链接已复制', icon: 'none' }),
  })
}

function copyText(text: string, title = '已复制') {
  uni.setClipboardData({
    data: text,
    success: () => uni.showToast({ title, icon: 'none' }),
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
      if (!res.confirm) return
      const session = activeSession.value
      if (!session?.serverSessionId) return
      try {
        await assistantApi.reset({ sessionId: session.serverSessionId })
      } catch {
        // 重置失败不阻断本地清屏
      }
      stopInFlight()
      const target = activeSession.value
      if (!target) return
      // 重置后回到空态欢迎页（不再预置欢迎气泡）
      target.messages = []
      target.title = '新对话'
      target.updatedAt = Date.now()
      persistSessions()
      scrollToBottom()
    },
  })
}

/** 商品详情页带着上下文打开：沿用同上下文会话；跨上下文且有历史时新起一轮 */
async function openWithProductContext(slug: string) {
  const current = activeSession.value
  if (!current || (hasUserMessages(current) && current.contextSlug !== slug)) {
    createSession({ contextSlug: slug })
  } else {
    current.contextSlug = slug
  }
  const data = await ensureServerSession(slug)
  if (data) {
    const target = activeSession.value
    if (target) {
      target.context = data.context ?? null
      context.value = data.context ?? null
      persistSessions()
    }
  }
}

/** 初始化入口（面板 / 独立页共用）：bootstrap → 可选上下文 / 开屏初始问题 */
async function init(options?: { q?: string; slug?: string }) {
  ensureNamespace()
  const ok = await ensureBootstrapped()
  if (!ok) return
  if (options?.q) {
    createSession({ contextSlug: options.slug })
    if (options.slug) await ensureServerSession(options.slug)
    await send(options.q)
    return
  }
  if (options?.slug) {
    await openWithProductContext(options.slug)
    return
  }
  scrollToBottom()
}

/** 悬浮球 / 客服页入口：打开半屏面板并按需应用上下文 / 初始问题 */
async function openWithIntent(options?: { q?: string; slug?: string }) {
  ensureNamespace()
  visible.value = true
  mode.value = 'half'
  drawerOpen.value = false
  scrollToBottom()
  await init(options)
}

function __resetForTest() {
  gen += 1
  stopReveal()
  visible.value = false
  mode.value = 'half'
  drawerOpen.value = false
  input.value = ''
  inputFocus.value = false
  sending.value = false
  asrAvailable.value = false
  quickQuestions.value = []
  context.value = null
  welcome.value = DEFAULT_WELCOME
  sessions.value = []
  activeSessionId.value = ''
  anchorId.value = 'chat-bottom'
  fabPos.value = null
  config.value = null
  loadedNamespace = ''
  bootstrappedFor = ''
  bootstrapInFlight = null
  msgSeq = Date.now()
}

/** 供测试注入/读取命名空间加载状态 */
function __getLoadedNamespace() {
  return loadedNamespace
}

export function useAssistantChat() {
  return {
    visible,
    mode,
    drawerOpen,
    input,
    inputFocus,
    sending,
    asrAvailable,
    quickQuestions,
    context,
    contextSlug,
    welcome,
    welcomeSuggestions,
    sessions,
    activeSessionId,
    activeSession,
    messages,
    groupedSessions,
    anchorId,
    fabPos,
    config,
    ensureNamespace,
    ensureBootstrapped,
    saveFabPos,
    open,
    close,
    setMode,
    toggleDrawer,
    toggleMessageTools,
    createSession,
    switchSession,
    deleteSession,
    send,
    stopGeneration,
    retryMessage,
    refTitle,
    refUrl,
    copyReference,
    copyText,
    runAction,
    resetChat,
    init,
    openWithIntent,
    openWithProductContext,
    openHumanService,
    scrollToBottom,
    __resetForTest,
    __getLoadedNamespace,
  }
}
