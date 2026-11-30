/**
 * 专属顾问 API（advisor-assignment-plan Phase A+B）
 *
 * 与旧 `staffApi.list()` 的区别：不再拉全量列表让客户挑，而是由后端按负载均衡
 * 分配一位「我的专属顾问」并保持粘性，支持限次换人；投递形态由后端决定
 * （PLUGIN「联系我」插件 / QR 二维码兜底）。
 *
 * 未登录匿名可用：带 `x-anon-id` 归属分配（登录后后端 lazy 升级为 USER 主体）。
 * 宿主通过 `x-client-host` 上报，只有 mp-weixin 才允许插件投递。
 */
import type { AdvisorDelivery, AdvisorView } from '@meiliclub/shared'
import { getOrCreateAnonId } from '@/api/assistant'
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export type { AdvisorDelivery, AdvisorView }

/** 顾问场景来源（后端决定首次分配归因） */
export type AdvisorSource = 'STAFF_PAGE' | 'REDEEM' | 'MALL' | 'KF_UPGRADE'

/** 当前宿主环境标识（后端据此决定是否允许插件投递） */
function clientHost(): string {
  // #ifdef MP-WEIXIN
  return 'mp-weixin'
  // #endif
  // #ifdef MP-ALIPAY
  return 'mp-alipay'
  // #endif
  // #ifdef H5
  return 'h5'
  // #endif

  return 'unknown'
}

function anonHeader(): Record<string, string> {
  return {
    'x-anon-id': getOrCreateAnonId(),
    'x-client-host': clientHost(),
  }
}

export const advisorApi = {
  /** 解析我的专属顾问（粘性命中或首次分配） */
  get: (source: AdvisorSource = 'STAFF_PAGE') =>
    http.get<AdvisorView>(
      API_ENDPOINTS.advisor,
      { source },
      { showLoading: false, header: anonHeader() },
    ),

  /** 换一位顾问（配额超限后端返回 ADVISOR_ROTATE_LIMIT） */
  rotate: (source: AdvisorSource = 'STAFF_PAGE') =>
    http.post<AdvisorView>(API_ENDPOINTS.advisorRotate, { source }, { header: anonHeader() }),

  /** 「联系我」插件回调结果上报（弱信号审计，失败静默） */
  reportPluginResult: (data: { errcode: number; employeeId: string; notifytype?: number }) =>
    http.post<{ ok: boolean }>(API_ENDPOINTS.advisorPluginResult, data, {
      showLoading: false,
      header: anonHeader(),
    }),
}
