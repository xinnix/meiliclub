/**
 * 推荐有礼 API：总览（推荐码/奖励配置/统计）、我的推荐列表、绑定推荐码
 */
import type { ReferralBoundSource } from '@meiliclub/shared'
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export type ReferralRelationStatus = 'BOUND' | 'COMPLETED' | 'REJECTED'

export interface ReferralOverview {
  referralCode: string
  /** 好友新人礼积分（来自启用策略；null = 运营未配置，前端用通用文案） */
  rewardForReferee: number | null
  /** 我的首单奖积分（来自启用策略；null = 未配置） */
  rewardForReferrer: number | null
  /** 好友新人兑换卡名（首单完成发放；null = 未配置券策略） */
  couponRewardForReferee: string | null
  /** 我的推荐人兑换卡名（null = 未配置） */
  couponRewardForReferrer: string | null
  /** 每月计入奖励的好友上限（策略频控；null = 未配置） */
  monthlyCap: number | null
  stats: { total: number; completed: number }
  latestCompleted: {
    refereeNickname?: string | null
    refereeAvatar?: string | null
    rewardedAt: string | null
  } | null
}

export interface ReferralItem {
  id: string
  status: ReferralRelationStatus
  createdAt: string
  referee: { nickname: string; avatar?: string | null }
  /** 防刷拒绝原因（仅 REJECTED） */
  rejectReason?: string | null
}

export const referralApi = {
  /** 推荐页总览（需登录；首次调用会懒生成我的推荐码） */
  getOverview() {
    return http.get<ReferralOverview>(API_ENDPOINTS.referralOverview)
  },

  /** 我的推荐列表（推荐人视角） */
  getMyReferrals(params: { page?: number; pageSize?: number } = {}) {
    return http.get<ReferralItem[]>(API_ENDPOINTS.referralMyList, params)
  },

  /** 绑定推荐码（登录后提交；分享路径 ?ref= 解析值） */
  bind(data: { code: string; source?: ReferralBoundSource }) {
    return http.post<{ bound: boolean }>(API_ENDPOINTS.referralBind, data)
  },
}
