/**
 * 渠道 API（A-P3 到店券与门店线，C3）
 * 门店列表 / 我的绑定与换绑 / 可领到店券 / 领取（选店 + 0 元到店单）。
 * 类型对齐后端 zod 契约（infra/shared/src/channel.ts / store-coupon.ts 与 channel 服务出参）。
 */
import type { AdvisorDelivery } from '@meiliclub/shared'
import { API_ENDPOINTS } from '@/config/api'
import { getClientHost } from '@/utils/client-host'
import { http } from '@/utils/http'

/** 门店列表项（GET /channel/stores） */
export interface ChannelStore {
  id: string
  name: string
  address: string | null
  phone: string | null
  latitude: number | null
  longitude: number | null
  /** 距查询坐标的球面距离（米）；未授权定位或门店无坐标时为 null */
  distanceMeters: number | null
  /** 在册美容师数 */
  staffCount: number
}

export interface ChannelStoreListResult {
  items: ChannelStore[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

/** 可领到店券（GET /channel/coupon-templates） */
export interface ChannelCouponTemplate {
  id: string
  name: string
  kind: 'REDEEM' | 'STORE_VISIT'
  /** 券面展示价（分）：票据上的「价值」 */
  displayPriceFen: number
  validDays: number
  perUserLimit: number
  /** 关联的测肤到店项目（SkinServiceItem）；null = 不关联 */
  serviceItemId: string | null
  claimedCount: number
  /** 剩余可领数；null = 不限 */
  remaining: number | null
  product: { id: string; name: string; coverImage: string | null } | null
}

/** 门店绑定的企微活码（美容师引导态展示） */
export interface ChannelLiveCode {
  id: string
  name: string
  qrUrl: string | null
  status: string
}

export interface ChannelStoreStaff {
  id: string
  name: string
  phone: string | null
  /** 配对 Employee id（AdvisorCell 插件审计回告用） */
  employeeId?: string | null
  /** 配对 Employee 的头像（REST 出口已拼完整 URL）；未配对为 null */
  avatar?: string | null
  /** 配对 Employee 的职务（如「资深美容师」）；未配对为 null */
  title?: string | null
}

export interface ChannelBinding {
  id: string
  storeId: string | null
  storeStaffId: string | null
  dealerExternalId: number | null
  source: string
  status: string
  createdAt: string
  /** 是否已确认加该美容师企微好友（false = 分享继承待加企微） */
  staffWecomAdded?: boolean
  staffWecomAddedAt?: string | null
  /** 绑定了美容师但未加企微时的个人投递信息（PLUGIN/QR） */
  staffDelivery?: AdvisorDelivery | null
  store: {
    id: string
    name: string
    address: string | null
    phone: string | null
    latitude: number | null
    longitude: number | null
    liveCode: ChannelLiveCode | null
  } | null
  storeStaff: ChannelStoreStaff | null
}

/** 跨店加好友切换门店后的待展示提示（服务端持久化，展示一次后 ack 清除） */
export interface ChannelSwitchNotice {
  bindingId: string
  storeId: string
  storeName: string
  storeStaffId: string
  staffName: string
  /** 本次切换消耗的换绑次数（固定为 1） */
  consumedRebinds: number
  /** 12 个月内剩余换绑次数 */
  remainingRebinds: number
  /** 切换时刻（ISO） */
  switchedAt: string
}

export interface ChannelBindingResult {
  binding: ChannelBinding | null
  /** 12 个月内剩余换绑次数 */
  remainingRebinds: number
  /** 跨店随美容师切换后的待展示提示；无待提示时为 null */
  switchNotice?: ChannelSwitchNotice | null
}

/** 领取到店券结果（POST /channel/coupons/claim） */
export interface ClaimStoreCouponResult {
  coupon: {
    id: string
    status: string
    expireAt: string
    claimedStoreId: string | null
    fulfillOrderId: string | null
    template: { id: string; name: string; displayPriceFen: number; validDays: number }
  }
  order: {
    id: string
    orderNo: string
    status: string
    totalAmountFen: number
    originalAmountFen: number
    discountFen: number
    fulfillType: string
    expireAt: string | null
  }
  store: { id: string; name: string; address: string | null } | null
  /** QR 内容：订单号 + 券码（HMAC 短签） */
  code: string
  binding: { id: string; storeId: string | null; storeStaffId: string | null } | null
}

export interface CouponForSelectStoreResult {
  coupon: {
    id: string
    status: 'ISSUED' | 'REDEEMED' | 'EXPIRED' | string
    expireAt: string
    claimedStoreId: string | null
    fulfillOrderId: string | null
  }
  template: {
    id: string
    name: string
    displayPriceFen: number
    validDays: number
    serviceItemId: string | null
    storeScopeType: 'ALL' | 'SELECTED' | string
    storeScopeIds: string[]
    product: { id: string; name: string; coverImage: string | null } | null
    serviceItem: { id: string; name: string; coverImage: string | null } | null
  }
}

export const channelApi = {
  /** 门店列表：有坐标按距离升序（服务端算）；q 搜名称/地址；serviceItemId 限该服务适用门店 */
  listStores: (
    params?: {
      lat?: number
      lng?: number
      q?: string
      serviceItemId?: string
      page?: number
      pageSize?: number
    },
    options?: { showLoading?: boolean },
  ) =>
    http.get<ChannelStoreListResult>(API_ENDPOINTS.channelStores, params, {
      showLoading: options?.showLoading ?? false,
    }),

  /** 我的绑定：门店 + 美容师 + 换绑剩余次数 + 未加企微时个人投递信息 */
  getBinding: () =>
    http.get<ChannelBindingResult>(API_ENDPOINTS.channelBinding, undefined, {
      showLoading: false,
      header: { 'x-client-host': getClientHost() },
    }),

  /** 换绑门店（12 个月内最多 2 次；同店幂等不消耗次数） */
  rebind: (storeId: string) =>
    http.post<ChannelBindingResult>(API_ENDPOINTS.channelRebind, { storeId }),

  /** 跨店切换提示已读/关闭（清空服务端待提示状态） */
  ackSwitchNotice: () =>
    http.post<{ acknowledged: boolean }>(API_ENDPOINTS.channelBindingSwitchNoticeAck, {}),

  /** 可领到店券列表（已领满的过滤掉）；serviceItemId 按测肤到店项目预选 */
  listClaimableCouponTemplates: (params?: { serviceItemId?: string }) =>
    http.get<ChannelCouponTemplate[]>(API_ENDPOINTS.channelCouponTemplates, params, {
      showLoading: false,
    }),

  /** 领取到店券：选店 + 绑定门店 + 0 元到店单（后端单事务幂等） */
  claimCoupon: (data: { templateId: string; storeId: string }) =>
    http.post<ClaimStoreCouponResult>(API_ENDPOINTS.channelCouponClaim, data),

  /** 已入包到店券选店上下文（供 /pages/store/claim?couponId= 展示券摘要与过滤门店） */
  getCouponForSelectStore: (couponId: string) =>
    http.get<CouponForSelectStoreResult>(API_ENDPOINTS.channelCouponDetail(couponId), undefined, {
      showLoading: false,
    }),

  /** 为已入包到店券选定门店并生成 0 元到店单与核销码（不重置原有效期） */
  selectStoreForCoupon: (couponId: string, storeId: string) =>
    http.post<ClaimStoreCouponResult>(API_ENDPOINTS.channelCouponSelectStore(couponId), {
      storeId,
    }),
}
