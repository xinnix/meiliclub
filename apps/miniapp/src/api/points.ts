import type { AddressSnapshot } from './mall'
/**
 * 积分商城 API：礼品浏览、积分摘要/流水、兑换、兑换记录
 */
import { API_ENDPOINTS } from '@/config/api'
import { http } from '@/utils/http'

export interface GiftCard {
  id: string
  name: string
  description?: string
  coverImage?: string
  category?: string
  pointsPrice: number
  /** 现金价格（分）；0 = 纯积分兑换，>0 需在积分外支付该金额 */
  cashPriceFen?: number
  stock: number
}

export type PointsReasonCode =
  | 'REGISTER_WELCOME'
  | 'ORDER_PAID'
  | 'ORDER_REDEEM'
  | 'ORDER_REDEEM_REFUND'
  | 'ADMIN_ADJUST'
  | 'MARKETING_GRANT'

export interface PointsLedgerRow {
  id: string
  delta: number
  balanceAfter: number
  reason: string
  reasonCode: PointsReasonCode
  refOrderId?: string
  createdAt: string
}

export const POINTS_REASON_TEXT: Record<PointsReasonCode, string> = {
  REGISTER_WELCOME: '注册欢迎',
  ORDER_PAID: '订单奖励',
  ORDER_REDEEM: '积分兑换',
  ORDER_REDEEM_REFUND: '兑换退回',
  ADMIN_ADJUST: '手动调整',
  MARKETING_GRANT: '活动奖励',
}

export interface LevelInfo {
  id: string
  name: string
  icon?: string
  benefits?: string[]
  minGrowthValue?: number
}

export interface PointsSummary {
  pointsBalance: number
  totalPaidFen?: number
  level: LevelInfo | null
  nextLevel: { name: string; minGrowthValue: number } | null
  /** 本期成长值（注册日起 12 个月窗口内，等级判定口径） */
  cycleGrowthValue: number
  /** 终身累计成长值（荣誉口径） */
  lifetimeGrowthValue: number
  /** 本期结束时刻（ISO）；到期按本期成长值重匹配等级 */
  cycleEndAt: string | null
  nextGapGrowth: number | null
}

export interface RedeemOrder {
  id: string
  orderNo: string
  status: 'PENDING' | 'PAID' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED'
  pointsCost?: number
  /** 现金价格（分）；>0 表示含现金支付部分 */
  totalAmountFen?: number
  quantity: number
  createdAt: string
  shipCompany?: string
  shipNo?: string
  gift?: { id: string; name: string; coverImage?: string }
  addressSnapshot?: AddressSnapshot
}

export const giftApi = {
  /** 上架礼品列表（公开端点） */
  list() {
    return http.get<GiftCard[]>(API_ENDPOINTS.gifts)
  },
}

export const pointsApi = {
  /** 积分余额 + 等级 + 下一等级进度 */
  getSummary() {
    return http.get<PointsSummary>(API_ENDPOINTS.pointsSummary)
  },

  /** 积分流水（分页字段在响应顶层：total/page/totalPages） */
  getLedger(params: { page?: number; limit?: number } = {}) {
    return http.get<PointsLedgerRow[]>(API_ENDPOINTS.pointsLedger, params)
  },

  /** 积分兑换（选收货地址） */
  redeem(data: { giftId: string; addressId: string }) {
    return http.post<RedeemOrder>(API_ENDPOINTS.pointsRedeem, data)
  },

  /** 兑换记录（分页字段在响应顶层，含物流） */
  listRedeemOrders(params: { page?: number; limit?: number } = {}) {
    return http.get<RedeemOrder[]>(API_ENDPOINTS.pointsRedeemOrders, params)
  },
}
