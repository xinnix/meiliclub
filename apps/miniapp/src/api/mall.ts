/**
 * 商城 API：商品（复用公开 products 端点）、地址、订单、支付
 */
import type { OrderBeauticianGuideResponse } from '@meiliclub/shared'
import { API_ENDPOINTS } from '@/config/api'
import { getClientHost } from '@/utils/client-host'
import { http } from '@/utils/http'

export type { OrderBeauticianGuideResponse }

export interface MallProduct {
  id: string
  name: string
  slug: string
  description?: string
  shortDescription?: string
  coverImage?: string
  images?: string[]
  category?: string
  categoryId?: string | null
  priceFen: number
  originalPriceFen?: number
  features?: unknown
  stock?: number | null // 售卖库存；null/缺省 = 不限，0 = 售罄
  /** 所属分类为「仅展示不售卖」（门店产品，如门店产品）：仅展示价格，不可加购/下单 */
  displayOnly?: boolean
}

/** 商城分类（公开接口 GET /products/categories：仅 ACTIVE 且有上架商品，按 sort 排序） */
export interface MallProductCategory {
  id: string
  name: string
  sort?: number
  productCount?: number
  displayOnly?: boolean
}

/** 首页「今日为你选」条目：商品 + 选品理由（reason=null 前端回落 shortDescription） */
export interface MallRecommendProduct extends MallProduct {
  reason: { type: string; text: string } | null
}

export interface MallAddress {
  id: string
  receiver: string
  phone: string
  province: string
  city: string
  district: string
  detail: string
  isDefault: boolean
}

export interface MallCoupon {
  id: string
  token: string
  status: 'ISSUED' | 'REDEEMED' | 'EXPIRED'
  expireAt: string
  template: {
    name: string
    validDays: number
    product: { id: string; name: string; priceFen: number; coverImage: string | null }
  }
  order?: { orderNo: string; status: string } | null
}

/** 到店券附加信息（kind=STORE_VISIT；兑换卡为 null） */
export interface MyStoreVisitCoupon {
  /** QR 内容：订单号 + HMAC 券码；密钥缺失时为 null */
  code: string | null
  orderId: string | null
  orderNo: string | null
  orderStatus: string | null
  storeId: string | null
  storeName: string | null
  /** 到店单原值（模板服务展示价） */
  originalAmountFen: number | null
  expireAt: string
}

/** 我的券列表项（兑换卡 + 到店券 + 商城抵扣券） */
export interface MyCoupon {
  id: string
  token: string
  /** REDEEM 兑换卡 / STORE_VISIT 到店券 / MALL_DISCOUNT 商城抵扣券 */
  kind: 'REDEEM' | 'STORE_VISIT' | 'MALL_DISCOUNT'
  status: 'ISSUED' | 'REDEEMED' | 'EXPIRED'
  /** 发放通道：SIDEBAR / MARKETING / STORE_CLAIM / WELCOME_GIFT */
  issuedVia: 'SIDEBAR' | 'MARKETING' | 'STORE_CLAIM' | 'WELCOME_GIFT' | string
  expireAt: string
  redeemedAt: string | null
  couponName: string
  productName: string | null
  coverImage: string | null
  order?: { orderNo: string; status: string } | null
  /** 商城抵扣券专属 */
  discountFen?: number
  minOrderFen?: number
  applyScopeType?: 'ALL' | 'CATEGORY' | 'PRODUCT'
  applyScopeIds?: string[]
  applyScopeSummary?: string | null
  firstProductSlug?: string | null
  validStartAt?: string | null
  /** 到店券专属（含券码/门店/到店单状态；先入包未选店时 orderId/code 为 null） */
  serviceItemId?: string | null
  storeScopeType?: 'ALL' | 'SELECTED' | string
  storeScopeIds?: string[]
  storeVisit?: MyStoreVisitCoupon | null
}

export interface PreviewOrderCouponItem {
  couponId: string
  templateId: string
  couponName: string
  applyScopeType: 'ALL' | 'CATEGORY' | 'PRODUCT'
  applyScopeIds: string[]
  minOrderFen: number
  discountFen: number
  validStartAt: string | null
  expireAt: string
  usable: boolean
  unusableReason: string | null
  originalAmountFen: number
  eligibleAmountFen: number
  estimatedDiscountFen: number
  finalAmountFen: number
}

export interface PreviewOrderCouponsResult {
  originalAmountFen: number
  coupons: PreviewOrderCouponItem[]
  bestCouponId: string | null
}

export interface AddressSnapshot {
  receiver: string
  phone: string
  province: string
  city: string
  district: string
  detail: string
}

export type OrderStatus =
  | 'PENDING'
  | 'PAID'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'REFUNDING'
  | 'REFUNDED'
  | 'CANCELLED'

export type OrderSource =
  | 'KF_SESSION'
  | 'MINIAPP'
  | 'ADMIN_MANUAL'
  | 'POINTS_REDEEM'
  | 'COUPON_REDEEM'
  | 'STORE'
  | 'STORE_COUPON'

export type OrderRefundRequestStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED'

export interface MallOrderItem {
  id: string
  productId: string
  quantity: number
  unitPriceFen: number
  totalAmountFen: number
  product?: Pick<MallProduct, 'id' | 'name' | 'slug' | 'coverImage' | 'priceFen'>
}

export interface MallOrder {
  id: string
  orderNo: string
  status: OrderStatus
  source?: OrderSource
  store?: { id: string; name: string; address?: string | null } | null
  quantity: number
  unitPriceFen: number
  originalAmountFen?: number | null
  discountFen?: number
  discountCouponId?: string | null
  totalAmountFen: number
  /** 0 元免兑直付标记：为 true 时跳过微信支付 */
  skipPayment?: boolean
  pointsCost?: number
  expireAt?: string
  paidAt?: string
  createdAt: string
  paidTransactionId?: string | null
  shipCompany?: string | null
  shipNo?: string | null
  shippedAt?: string | null
  confirmedAt?: string | null
  refundRequestStatus?: OrderRefundRequestStatus
  refundRequestReason?: string | null
  refundRequestNote?: string | null
  refundRequestedAt?: string | null
  refundReviewedAt?: string | null
  refundRejectReason?: string | null
  product?: Pick<MallProduct, 'id' | 'name' | 'slug' | 'coverImage'>
  gift?: { id: string; name: string; coverImage?: string }
  items?: MallOrderItem[]
  addressSnapshot?: AddressSnapshot
}

export interface OrderListResult {
  list: MallOrder[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

/** uni.requestPayment 所需支付参数 */
export interface PayParams {
  orderNo: string
  totalAmountFen: number
  timeStamp: string
  nonceStr: string
  package: string
  signType: string
  paySign: string
}

export const ORDER_STATUS_TEXT: Record<OrderStatus, string> = {
  PENDING: '待支付',
  PAID: '待发货',
  SHIPPED: '待收货',
  COMPLETED: '已完成',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
  CANCELLED: '已取消',
}

/** 分 → 元字符串 */
export function formatPrice(fen: number): string {
  return (fen / 100).toFixed(2)
}

export const productApi = {
  listActive: () => http.get<MallProduct[]>(API_ENDPOINTS.productsActive),
  listCategories: () =>
    http.get<MallProductCategory[]>(API_ENDPOINTS.productsCategories, undefined, {
      showLoading: false,
    }),
  listRecommendations: () =>
    http.get<MallRecommendProduct[]>(API_ENDPOINTS.productsRecommendations),
  getBySlug: (slug: string) => http.get<MallProduct>(API_ENDPOINTS.productDetail(slug)),
}

export const mallApi = {
  // ─── 地址 ───
  listAddresses: () => http.get<MallAddress[]>(API_ENDPOINTS.mallAddresses),
  createAddress: (data: Omit<MallAddress, 'id' | 'isDefault'> & { isDefault?: boolean }) =>
    http.post<MallAddress>(API_ENDPOINTS.mallAddresses, data),
  updateAddress: (id: string, data: Partial<MallAddress>) =>
    http.put<MallAddress>(API_ENDPOINTS.mallAddressDetail(id), data),
  deleteAddress: (id: string) => http.delete<{ id: string }>(API_ENDPOINTS.mallAddressDetail(id)),

  // ─── 订单 ───
  createOrder: (data: {
    productId?: string
    addressId: string
    quantity?: number
    items?: { productId: string; quantity: number }[]
    referralCode?: string
    couponId?: string
  }) => http.post<MallOrder>(API_ENDPOINTS.mallOrders, data),
  /** 下单可用商城抵扣券预估 */
  previewOrderCoupons: (data: { items: { productId: string; quantity: number }[] }) =>
    http.post<PreviewOrderCouponsResult>(API_ENDPOINTS.mallOrderPreviewCoupons, data, {
      showLoading: false,
    }),
  listOrders: (params?: { page?: number; limit?: number; status?: OrderStatus }) =>
    http.get<MallOrder[]>(API_ENDPOINTS.mallOrders, params),
  getOrder: (orderNo: string) => http.get<MallOrder>(API_ENDPOINTS.mallOrderDetail(orderNo)),
  /** 购后引导加美容师企微（支付结果页 / 订单详情页） */
  getOrderBeauticianGuide: (orderNo: string) =>
    http.get<OrderBeauticianGuideResponse>(
      API_ENDPOINTS.mallOrderBeauticianGuide(orderNo),
      undefined,
      {
        showLoading: false,
        header: { 'x-client-host': getClientHost() },
      },
    ),
  /** KF 卡片落地：把 PENDING 无主单绑定到当前用户（幂等） */
  claimOrder: (orderNo: string) => http.post<MallOrder>(API_ENDPOINTS.mallOrderClaim(orderNo)),
  /** 确认收货：微信支付单由服务端复核微信侧确认状态后落地完成 */
  confirmReceipt: (orderNo: string) =>
    http.post<MallOrder>(API_ENDPOINTS.mallOrderConfirmReceipt(orderNo)),
  /** 用户取消订单（待支付直接取消，或未核销的 STORE_COUPON 取消并退回券包待选店态） */
  cancelOrder: (orderNo: string) =>
    http.post<{ orderNo?: string; status?: string; couponRestored?: boolean }>(
      API_ENDPOINTS.mallOrderCancel(orderNo),
    ),
  /** 用户提交取消/退款售后申请 */
  submitRefundRequest: (orderNo: string, data: { reason: string; note?: string }) =>
    http.post<MallOrder>(API_ENDPOINTS.mallOrderRefundRequest(orderNo), data),
  couponDetail: (token: string) => http.get<MallCoupon>(API_ENDPOINTS.mallCouponDetail(token)),
  couponRedeem: (token: string, addressId: string) =>
    http.post<{ orderNo: string }>(API_ENDPOINTS.mallCouponRedeem(token), { addressId }),
  /** 我的兑换卡列表（营销发放归属 + 企微侧兑换绑定） */
  myCoupons: (options?: { showLoading?: boolean }) =>
    http.get<MyCoupon[]>(API_ENDPOINTS.mallMyCoupons, undefined, options),

  // ─── 支付 ───
  prepay: (orderNo: string) => http.post<PayParams>(API_ENDPOINTS.mallOrderPrepay(orderNo)),
}
