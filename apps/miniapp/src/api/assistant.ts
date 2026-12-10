/**
 * 商城 AI 助手 API（S5）：config / session / chat / reset / asr。
 * chat 为同步 LLM 调用（5-25s），per-request timeout 覆盖全局 10s；
 * 未登录匿名可用（x-anon-id 由页面生成并持久化，登录态自动带 Bearer 由 http.ts 承担）。
 */
import { API_CONFIG } from '@/config/api'
import { http } from '@/utils/http'

export interface AssistantSuggestedAction {
  type: 'go_product' | 'go_order_confirm' | 'open_customer_service'
  slug?: string
  items?: { slug: string; quantity: number }[]
  label: string
}

export interface AssistantContext {
  type: 'product'
  slug: string
  name: string
  coverImage: string | null
  priceFen: number
}

export interface AssistantConfig {
  enabled: boolean
  welcome: string
  quickQuestions: string[]
}

export interface AssistantSession {
  sessionId: string
  context: AssistantContext | null
  quickQuestions: string[]
  history: { role: 'user' | 'assistant'; content: string }[]
  /** 语音转写可用性（后端按平台参数实时判定）：控制「可按住转文字」文案与提示图标 */
  asrAvailable: boolean
}

/** 知识库参考标注（与后端 AssistantChatResponse.references 对齐） */
export interface AssistantReference {
  title: string
  url: string
}

export interface AssistantChatResult {
  sessionId: string
  reply: string
  references: AssistantReference[]
  degraded: boolean
  suggestedActions: AssistantSuggestedAction[]
  context: AssistantContext | null
  quickQuestions: string[]
}

/** 匿名会话归属 id（页面级生成持久化；8-64 位字母数字下划线连字符） */
export function getOrCreateAnonId(): string {
  let anonId = uni.getStorageSync('assistantAnonId') as string
  if (!anonId || !/^[\w-]{8,64}$/.test(anonId)) {
    anonId = `anon-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
    uni.setStorageSync('assistantAnonId', anonId)
  }
  return anonId
}

/** 匿名会话请求头：未登录时以 x-anon-id 归属会话（后端校验 8-64 位字母数字下划线连字符） */
function anonHeader(): { 'x-anon-id': string } {
  return { 'x-anon-id': getOrCreateAnonId() }
}

export const assistantApi = {
  config: (contextSlug?: string) =>
    http.get<AssistantConfig>('/assistant/config', { contextSlug }, { showLoading: false }),

  session: (data: { contextSlug?: string }) =>
    http.post<AssistantSession>('/assistant/session', data, {
      timeout: 15000,
      showLoading: false,
      header: anonHeader(),
    }),

  chat: (data: { sessionId: string; message: string; contextSlug?: string }) =>
    http.post<AssistantChatResult>('/assistant/chat', data, {
      timeout: 60000, // 同步 LLM + 工具循环预算 20s + 排队余量
      showLoading: false, // 页面自带 typing 指示器
      header: anonHeader(),
    }),

  reset: (data: { sessionId: string }) =>
    http.post<{ ok: boolean }>('/assistant/reset', data, { header: anonHeader() }),

  /**
   * 语音转文字（按住说话，assistant-voice-input-plan §4）：录音临时文件 → /assistant/asr → 文字。
   * 走 uni.uploadFile（multipart）而非 http 封装；认证与匿名头规则同 http.ts。
   * 失败（未配置/上游错/超时）reject Error(message)——文案后端已给可读值，调用方直接 toast。
   */
  asrTranscript: (filePath: string): Promise<string> => {
    const token = uni.getStorageSync('token')
    return new Promise((resolve, reject) => {
      uni.uploadFile({
        url: `${API_CONFIG.baseURL}/assistant/asr`,
        filePath,
        name: 'file',
        timeout: 20000,
        header: {
          ...anonHeader(),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        success: (res) => {
          try {
            const body = JSON.parse(res.data) as {
              success?: boolean
              message?: string
              data?: { text?: string }
            }
            if (res.statusCode >= 200 && res.statusCode < 300 && body.data?.text) {
              resolve(body.data.text)
            } else {
              reject(new Error(body.message || '语音识别失败，请重试'))
            }
          } catch {
            reject(new Error('语音识别失败，请重试'))
          }
        },
        fail: (err) =>
          reject(
            new Error(err.errMsg?.includes('timeout') ? '识别超时，请重试' : '网络异常，请重试'),
          ),
      })
    })
  },
}
