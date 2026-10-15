/**
 * 商城 AI 助手 API（S5）：config / session / chat / reset。
 * chat 为同步 LLM 调用（5-25s），per-request timeout 覆盖全局 10s；
 * 未登录匿名可用（x-anon-id 由页面生成并持久化，登录态自动带 Bearer 由 http.ts 承担）。
 */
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
}
