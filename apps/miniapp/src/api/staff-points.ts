/**
 * 员工积分 API（D5-B 员工钱包兑换）：走员工商城会话（staff-session）。
 * 端点契约见 api StaffPointsController（/api/staff/points*）；
 * 与顾客 points.ts 完全隔离——不同 token、不同端点前缀。
 */
import { staffRequest } from '@/utils/staff-session'

export interface StaffPointsAccount {
  identityType: string
  identityExtId: number
  name: string
  brandId: number
  balance: number
  totalEarned: number
}

export interface StaffPointsSummary {
  balance: number
  totalEarned: number
  hasAccount: boolean
  accounts: StaffPointsAccount[]
}

export interface StaffPointsLedgerItem {
  id: string
  type: string // EARN | REVOKE | IMPORT | REDEEM
  amount: number
  balanceAfter: number
  sourceType: string | null
  sourceId: string | null
  createdAt: string
}

export interface StaffPointsLedgerPage {
  items: StaffPointsLedgerItem[]
  total: number
  page: number
  pageSize: number
}

export interface StaffGift {
  id: string
  name: string
  description: string | null
  coverImage: string | null
  category: string | null
  pointsPrice: number
  cashPriceFen: number
  stock: number
}

export interface StaffRedeemOrder {
  id: string
  orderNo: string
  status: string
  pointsCost: number | null
  totalAmountFen: number
  createdAt: string
  gift: { id: string; name: string; coverImage: string | null } | null
}

/** 本人余额+账户（多身份并集；无账户返 0+空列表） */
export function staffPointsSummary() {
  return staffRequest<StaffPointsSummary>('/staff/points')
}

/** 明细分页（时间倒序） */
export function staffPointsLedger(page = 1, pageSize = 20) {
  return staffRequest<StaffPointsLedgerPage>(
    `/staff/points/ledger?page=${page}&pageSize=${pageSize}`,
  )
}

/** 可兑换礼品目录（与顾客同源，上架未删按 sort 升序） */
export function staffGiftList() {
  return staffRequest<StaffGift[]>('/staff/points/gifts')
}

/** 员工钱包兑换（纯积分礼品；地址随单提交落快照） */
export function staffRedeem(payload: {
  giftId: string
  address: {
    receiver: string
    phone: string
    province: string
    city: string
    district: string
    detail: string
  }
}) {
  return staffRequest<StaffRedeemOrder>('/staff/points/redeem', 'POST', payload)
}

/** 本人员工兑换单 */
export function staffRedeemOrders(page = 1, limit = 10) {
  return staffRequest<{ data: StaffRedeemOrder[]; total: number }>(
    `/staff/points/redeem-orders?page=${page}&limit=${limit}`,
  )
}
