import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_ASSISTANT_SESSIONS,
  sanitizeSessionsForStorage,
  useAssistantChat,
} from './useAssistantChat'

/**
 * 小芬会话 store 单测（模块级单例，无 Pinia）：
 * config/session 初始化、同步 chat + 打字机展示、停止生成 / 重新生成 / 代际号防竞态、
 * 多会话本地持久化与账号/匿名命名空间隔离、商品上下文 slug 传递。
 */

const assistantApiMock = vi.hoisted(() => ({
  config: vi.fn(),
  session: vi.fn(),
  chat: vi.fn(),
  reset: vi.fn(),
  asrTranscript: vi.fn(),
}))
vi.mock('@/api/assistant', () => ({ assistantApi: assistantApiMock }))

let storage: Record<string, any>
let uniMock: {
  getStorageSync: ReturnType<typeof vi.fn>
  setStorageSync: ReturnType<typeof vi.fn>
  showToast: ReturnType<typeof vi.fn>
  showModal: ReturnType<typeof vi.fn>
  setClipboardData: ReturnType<typeof vi.fn>
  navigateTo: ReturnType<typeof vi.fn>
}

function configResponse(overrides?: Record<string, any>) {
  return {
    data: {
      enabled: true,
      welcome: '你好，我是小芬',
      quickQuestions: ['换季脸紧绷，先补哪个？'],
      ...overrides,
    },
  }
}

function sessionResponse(overrides?: Record<string, any>) {
  return {
    data: {
      sessionId: 'srv-1',
      context: null,
      quickQuestions: ['换季脸紧绷，先补哪个？'],
      history: [],
      asrAvailable: true,
      ...overrides,
    },
  }
}

function chatResponse(reply: string, overrides?: Record<string, any>) {
  return {
    data: {
      sessionId: 'srv-1',
      reply,
      references: [],
      degraded: false,
      suggestedActions: [],
      context: null,
      quickQuestions: [],
      ...overrides,
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 26, 10, 0, 0).getTime())
  storage = {}
  uniMock = {
    getStorageSync: vi.fn((key: string) => (key in storage ? storage[key] : '')),
    setStorageSync: vi.fn((key: string, value: any) => {
      storage[key] = value
    }),
    showToast: vi.fn(),
    showModal: vi.fn(),
    setClipboardData: vi.fn(),
    navigateTo: vi.fn(),
  }
  vi.stubGlobal('uni', uniMock)
  assistantApiMock.config.mockReset().mockResolvedValue(configResponse())
  assistantApiMock.session.mockReset().mockResolvedValue(sessionResponse())
  assistantApiMock.chat.mockReset().mockResolvedValue(chatResponse('你好呀'))
  assistantApiMock.reset.mockReset().mockResolvedValue({ data: { ok: true } })
  useAssistantChat().__resetForTest()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function flushMicro() {
  await vi.advanceTimersByTimeAsync(0)
}

describe('初始化：config + session 建档', () => {
  it('首次打开创建空会话（不预置欢迎气泡）并回填 asrAvailable / quickQuestions', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    const s = chat.sessions.value[0]
    expect(chat.visible.value).toBe(true)
    expect(assistantApiMock.config).toHaveBeenCalledTimes(1)
    expect(assistantApiMock.session).toHaveBeenCalledWith({ contextSlug: undefined })
    expect(chat.activeSession.value?.serverSessionId).toBe('srv-1')
    expect(chat.asrAvailable.value).toBe(true)
    expect(chat.welcome.value).toBe('你好，我是小芬')
    expect(chat.quickQuestions.value).toEqual(['换季脸紧绷，先补哪个？'])
    expect(s.messages).toEqual([])
    // 空态推荐提问：接口 1 条不足 3 条时由默认问题补齐
    expect(chat.welcomeSuggestions.value).toEqual([
      '换季脸紧绷，先补哪个？',
      '安瓶面膜多久敷一次？',
      '我的订单到哪了？',
    ])
  })

  it('服务端有历史回放时用历史建档（保留欢迎语 + 历史消息）', async () => {
    assistantApiMock.session.mockResolvedValue(
      sessionResponse({
        history: [
          { role: 'user', content: '我的订单到哪了' },
          { role: 'assistant', content: '正在为您查询' },
        ],
      }),
    )
    const chat = useAssistantChat()
    await chat.openWithIntent()
    const s = chat.activeSession.value!
    expect(s.title).toBe('我的订单到哪了')
    expect(s.messages.map((m) => m.content)).toEqual([
      '你好，我是小芬',
      '我的订单到哪了',
      '正在为您查询',
    ])
  })

  it('助手未开放（enabled=false）→ 提示并关闭面板', async () => {
    assistantApiMock.config.mockResolvedValue(configResponse({ enabled: false }))
    const chat = useAssistantChat()
    await chat.openWithIntent()
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '助手未开放' }))
    expect(chat.visible.value).toBe(false)
  })
})

describe('发送：同步 chat + 打字机展示', () => {
  it('推送用户消息与思考占位，同步返回后打字机逐步展示并写入 actions/references', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    let resolveChat: (v: any) => void = () => {}
    assistantApiMock.chat.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveChat = resolve
        }),
    )
    chat.input.value = '换季脸紧绷，先补哪个？'
    const sending = chat.send()
    await flushMicro()
    // 等待首包前：用户消息 + assistant typing 占位
    const session = chat.activeSession.value!
    expect(session.messages.at(-2)).toMatchObject({
      role: 'user',
      content: '换季脸紧绷，先补哪个？',
    })
    expect(session.messages.at(-1)).toMatchObject({
      role: 'assistant',
      typing: true,
      streaming: true,
    })
    expect(chat.sending.value).toBe(true)
    expect(chat.input.value).toBe('')

    resolveChat(
      chatResponse('推荐**补水精华**', {
        references: [{ title: '换季护肤指南', url: 'https://a.test/x' }],
        suggestedActions: [{ type: 'go_product', slug: 'p1', label: '看商品' }],
      }),
    )
    await sending
    const assistant = chat.activeSession.value!.messages.at(-1)!
    // 刚返回：打字机尚未展示完
    expect(assistant.streaming).toBe(true)
    expect(assistant.content).toBe('')
    expect(assistant.actions).toEqual([{ type: 'go_product', slug: 'p1', label: '看商品' }])
    expect(assistant.references?.length).toBe(1)

    await vi.advanceTimersByTimeAsync(2400)
    expect(assistant.streaming).toBe(false)
    expect(assistant.content).toBe('推荐**补水精华**')
    expect(chat.sending.value).toBe(false)
    // 落盘内容已包含回复
    const persisted = storage['assistant_chat_sessions_v1:anon'] as any[]
    expect(persisted[0].messages.at(-1).content).toBe('推荐**补水精华**')
  })

  it('回复失败显示错误气泡并 toast，可重新生成', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    assistantApiMock.chat.mockRejectedValueOnce(new Error('boom'))
    await chat.send('你好')
    await vi.advanceTimersByTimeAsync(2400)
    const failed = chat.activeSession.value!.messages.at(-1)!
    expect(failed.isError).toBe(true)
    expect(failed.content).toBe('回复失败，请稍后再试')
    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '回复失败，请稍后再试' }),
    )

    assistantApiMock.chat.mockResolvedValueOnce(chatResponse('重试成功'))
    chat.retryMessage(failed.id)
    await flushMicro()
    await vi.advanceTimersByTimeAsync(2400)
    const msgs = chat.activeSession.value!.messages
    expect(msgs.filter((m) => m.role === 'user')).toHaveLength(1)
    expect(msgs.at(-1)?.content).toBe('重试成功')
  })
})

describe('停止生成与代际号防竞态', () => {
  it('等待响应时停止生成 → 忽略迟到响应并标记已停止', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    let resolveChat: (v: any) => void = () => {}
    assistantApiMock.chat.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveChat = resolve
        }),
    )
    const p = chat.send('查积分')
    await flushMicro()
    chat.stopGeneration()
    expect(chat.sending.value).toBe(false)
    expect(chat.activeSession.value!.messages.at(-1)).toMatchObject({ stopped: true, content: '' })

    resolveChat(chatResponse('迟到的回复'))
    await p
    await vi.advanceTimersByTimeAsync(2400)
    expect(chat.activeSession.value!.messages.at(-1)?.content).toBe('')
  })

  it('打字机展示中停止 → 保留已展示部分并标记已停止', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    assistantApiMock.chat.mockResolvedValueOnce(chatResponse('一二三四五六七八九十'))
    await chat.send('数数')
    await vi.advanceTimersByTimeAsync(48) // 展示前两帧
    chat.stopGeneration()
    const stopped = chat.activeSession.value!.messages.at(-1)!
    expect(stopped.stopped).toBe(true)
    expect(stopped.streaming).toBe(false)
    expect(stopped.content.length).toBeGreaterThan(0)
    expect(stopped.content.length).toBeLessThan(10)
  })
})

describe('多会话持久化与命名空间隔离', () => {
  it('新建对话 / 切换会话保留各自消息并落盘，最多 20 条', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    assistantApiMock.chat.mockResolvedValue(chatResponse('第一次回复'))
    await chat.send('第一个问题')
    await vi.advanceTimersByTimeAsync(2400)
    const firstId = chat.activeSessionId.value

    chat.createSession()
    expect(chat.activeSessionId.value).not.toBe(firstId)
    expect(chat.activeSession.value?.title).toBe('新对话')
    assistantApiMock.chat.mockResolvedValue(chatResponse('第二次回复'))
    await chat.send('第二个问题')
    await vi.advanceTimersByTimeAsync(2400)
    expect(chat.sessions.value).toHaveLength(2)
    expect(chat.sessions.value[0].title).toBe('第二个问题')

    // 切回第一个会话：本地快照恢复
    chat.switchSession(firstId)
    expect(chat.messages.value.some((m) => m.content === '第一个问题')).toBe(true)
    expect(chat.messages.value.at(-1)?.content).toBe('第一次回复')

    const stored = storage['assistant_chat_sessions_v1:anon'] as any[]
    expect(stored).toHaveLength(2)
    // 瞬态字段不落盘
    for (const s of stored) {
      for (const m of s.messages) {
        expect(m.typing).toBeUndefined()
        expect(m.streaming).toBeUndefined()
      }
    }
  })

  it('按登录账号 / 匿名身份命名空间隔离会话', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    assistantApiMock.chat.mockResolvedValue(chatResponse('匿名回复'))
    await chat.send('匿名问题')
    await vi.advanceTimersByTimeAsync(2400)
    expect(storage['assistant_chat_sessions_v1:anon']).toBeTruthy()

    // 模拟登录后切换身份
    storage.token = 'jwt-token'
    storage.userInfo = { id: 'u-1' }
    assistantApiMock.session.mockResolvedValue(sessionResponse({ sessionId: 'srv-u1' }))
    await chat.openWithIntent()
    expect(chat.__getLoadedNamespace()).toBe('user:u-1')
    expect(chat.sessions.value).toHaveLength(1)
    expect(chat.sessions.value[0].messages.some((m) => m.content === '匿名问题')).toBe(false)

    assistantApiMock.chat.mockResolvedValue(chatResponse('账号回复'))
    await chat.send('账号问题')
    await vi.advanceTimersByTimeAsync(2400)
    expect(storage['assistant_chat_sessions_v1:user:u-1']).toBeTruthy()
    expect(
      (storage['assistant_chat_sessions_v1:anon'] as any[]).some((s) =>
        s.messages.some((m: any) => m.content === '账号问题'),
      ),
    ).toBe(false)
  })

  it('sanitizeSessionsForStorage 裁剪到 20 条并剥离瞬态字段', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      id: `s${i}`,
      serverSessionId: 'srv',
      title: `标题${i}`,
      createdAt: i,
      updatedAt: i,
      contextSlug: '',
      context: null,
      messages: [
        { id: i, role: 'assistant' as const, content: 'x', typing: true, streaming: true },
      ],
    }))
    const result = sanitizeSessionsForStorage(many as any)
    expect(result).toHaveLength(MAX_ASSISTANT_SESSIONS)
    expect(result[0].messages[0].typing).toBeUndefined()
    expect(result[0].messages[0].streaming).toBeUndefined()
  })

  it('新建对话创建空会话，发出首条消息后才有消息', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    chat.createSession()
    expect(chat.messages.value).toEqual([])
    assistantApiMock.chat.mockResolvedValue(chatResponse('回复'))
    await chat.send('你好')
    expect(chat.messages.value[0]).toMatchObject({ role: 'user', content: '你好' })
  })

  it('删除当前会话后自动切换到下一个', async () => {
    const chat = useAssistantChat()
    await chat.openWithIntent()
    assistantApiMock.chat.mockResolvedValue(chatResponse('A'))
    await chat.send('问题A')
    await vi.advanceTimersByTimeAsync(2400)
    chat.createSession()
    assistantApiMock.chat.mockResolvedValue(chatResponse('B'))
    await chat.send('问题B')
    await vi.advanceTimersByTimeAsync(2400)
    const current = chat.activeSessionId.value
    chat.deleteSession(current)
    expect(chat.sessions.value).toHaveLength(1)
    expect(chat.activeSessionId.value).toBe(chat.sessions.value[0].id)
  })
})

describe('商品上下文与动作', () => {
  it('携带 slug 打开：session 传 contextSlug，chat 携带上下文', async () => {
    const productContext = {
      type: 'product' as const,
      slug: 'serum',
      name: '修护精华',
      coverImage: null,
      priceFen: 16800,
    }
    assistantApiMock.session.mockResolvedValue(
      sessionResponse({ context: productContext, quickQuestions: ['怎么用？'] }),
    )
    const chat = useAssistantChat()
    await chat.openWithIntent({ slug: 'serum' })
    expect(assistantApiMock.session).toHaveBeenLastCalledWith({ contextSlug: 'serum' })
    expect(chat.context.value?.name).toBe('修护精华')
    expect(chat.quickQuestions.value).toEqual(['怎么用？'])

    await chat.send('这个适合我吗')
    await vi.advanceTimersByTimeAsync(2400)
    expect(assistantApiMock.chat).toHaveBeenCalledWith(
      expect.objectContaining({ contextSlug: 'serum', message: '这个适合我吗' }),
    )
  })

  it('参考链接复制与建议动作跳转', async () => {
    const chat = useAssistantChat()
    chat.copyReference({ title: '指南', url: 'https://a.test/guide' })
    expect(uniMock.setClipboardData).toHaveBeenCalledWith(
      expect.objectContaining({ data: 'https://a.test/guide' }),
    )
    chat.runAction({ type: 'go_product', slug: 'p1', label: '看商品' })
    expect(uniMock.navigateTo).toHaveBeenCalledWith({ url: '/pages/product/detail?slug=p1' })
    chat.runAction({
      type: 'go_order_confirm',
      items: [{ slug: 'p1', quantity: 1 }],
      label: '去下单',
    })
    expect(uniMock.navigateTo).toHaveBeenCalledWith({ url: '/pages/login' })
  })
})
