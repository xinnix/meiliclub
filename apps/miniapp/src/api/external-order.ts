/**
 * 公域订单 API：抖音订单导入白名单的小程序侧（订单号核销领积分 + 我的核销记录）
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

/** 核销结果（后端 redeem 返回） */
export interface ExternalOrderRedeemResult {
  matchedCount: number
  pointsAwarded: number
  orders: {
    externalOrderNo: string
    skuName?: string | null
    paidAmountFen: number
    pointsAwarded: number
  }[]
}

/** 我的已核销公域订单（行粒度） */
export interface ExternalOrderRow {
  id: string
  parentExternalOrderNo: string
  skuName?: string | null
  skuCode?: string | null
  quantity: number
  paidAmountFen: number
  pointsAwarded: number
  redeemedAt: string
}

export interface ExternalOrderListResult {
  total: number
  page: number
  limit: number
  rows: ExternalOrderRow[]
}

export const externalOrderApi = {
  /** 输抖音父订单号核销（抖音 App 订单详情可复制） */
  redeem: (parentOrderNo: string, channel?: string) =>
    http.post<ExternalOrderRedeemResult>(API_ENDPOINTS.externalOrderRedeem, {
      parentOrderNo,
      channel,
    }),
  listMine: (params?: { page?: number; limit?: number }) =>
    http.get<ExternalOrderRow[]>(API_ENDPOINTS.externalOrders, params),
}
