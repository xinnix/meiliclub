/**
 * 服务台 API：服务档案（自声明偏好 + 授权设置）、服务动态、行为埋点
 * 后端：apps/api/src/modules/service-desk/rest/service-desk.controller.ts
 */
import type { PreferenceTier } from '@wesale/shared'
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export interface UserServicePreferences {
  favorites?: string[]
  taboo?: string[]
  budgetYuan?: number | null
  cycleDays?: number | null
}

/** 偏好题目（C 端视图：仅启用题，无 enabled 字段；管理端配置见 @wesale/shared PreferenceQuestionDef） */
export interface PreferenceQuestionView {
  key: string
  title: string
  subtitle: string
  summaryLabel: string
  options?: string[]
  maxSelect?: number
  tiers?: PreferenceTier[]
}

export type ContactWindow = 'ANYTIME' | 'MORNING' | 'AFTERNOON' | 'EVENING'

export interface ServiceProfile {
  preferences: UserServicePreferences | null
  onboardedAt: string | null
  aiPersonalization: boolean
  contactWindow: ContactWindow
}

/** 服务提醒读模型（C 端仅见展示字段，无来源/幂等键） */
export interface ServiceReminder {
  id: string
  type: 'LOGISTICS_SHIPPED' | 'LOGISTICS_DELIVERED' | 'REPURCHASE_WINDOW' | 'ADVISOR_ACTION'
  title: string
  body: string
  linkPath?: string | null
  occurredAt: string
  readAt?: string | null
  metadata?: Record<string, unknown>
}

export interface ServiceSummary {
  unreadCount: number
  reminders: ServiceReminder[]
}

export const CONTACT_WINDOW_TEXT: Record<ContactWindow, string> = {
  ANYTIME: '不限时间',
  MORNING: '上午（9:00-12:00）',
  AFTERNOON: '下午（12:00-18:00）',
  EVENING: '晚上（18:00-21:00）',
}

export const serviceDeskApi = {
  /** 服务档案（未登录 401，调用方自行守卫） */
  getProfile() {
    return http.get<ServiceProfile>(API_ENDPOINTS.serviceDeskProfile)
  },

  /** 偏好题目配置（公开端点，仅启用题、保序；失败由调用方回落 DEFAULT_QUESTIONS） */
  getPreferenceQuestions() {
    return http.get<{ questions: PreferenceQuestionView[] }>(
      API_ENDPOINTS.serviceDeskPreferenceQuestions,
    )
  },

  /** 写偏好；空对象 = 清空。成功即视为完成引导（onboardedAt 落库） */
  updatePreferences(preferences: UserServicePreferences) {
    return http.put<ServiceProfile>(API_ENDPOINTS.serviceDeskPreferences, preferences)
  },

  /** 授权设置（AI 个性化开关 / 联系时机偏好） */
  updateSettings(input: { aiPersonalization?: boolean; contactWindow?: ContactWindow }) {
    return http.put<ServiceProfile>(API_ENDPOINTS.serviceDeskSettings, input)
  },

  /** 行为埋点（匿名可上报；登录态后端自动关联 userId） */
  track(
    type: 'behavior.page_viewed' | 'behavior.product_viewed',
    payload: Record<string, unknown>,
  ) {
    return http.post<{ tracked: boolean }>(API_ENDPOINTS.eventsTrack, { type, payload })
  },

  /** 首页「今日为你」：未读数 + 最新 3 条可见提醒（未登录 401） */
  getSummary() {
    return http.get<ServiceSummary>(API_ENDPOINTS.serviceDeskSummary)
  },

  /** 服务动态分页列表（只返回时间窗内） */
  listReminders(page = 1, limit = 20) {
    return http.get<{ rows: ServiceReminder[]; total: number; page: number; limit: number }>(
      API_ENDPOINTS.serviceDeskReminders,
      { page, limit },
    )
  },

  /** 服务档案时间线：提醒 ∪ 订单 ∪ 兑换/核销流水归并 */
  listTimeline(page = 1, limit = 20) {
    return http.get<{
      rows: Array<{
        id: string
        kind: string
        title: string
        body: string
        linkPath?: string
        occurredAt: string
      }>
      total: number
      page: number
      limit: number
      hasMore: boolean
    }>(API_ENDPOINTS.serviceDeskTimeline, { page, limit })
  },

  /** 标记已读：ids 或 all */
  markRemindersRead(input: { ids?: string[]; all?: boolean }) {
    return http.post<{ updated: number }>(API_ENDPOINTS.serviceDeskRemindersRead, input)
  },
}
