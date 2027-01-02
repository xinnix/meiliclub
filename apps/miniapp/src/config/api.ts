/**
 * API 配置
 * 根据环境自动选择 API 基础 URL
 */

export interface ApiConfig {
  baseURL: string
  timeout: number
}

// 从环境变量获取 API 地址
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api'

// 配置
export const API_CONFIG: ApiConfig = {
  baseURL: API_BASE_URL,
  timeout: 10000,
}

// API 端点 - genModule 生成的模块会自动追加到此对象
export const API_ENDPOINTS = {
  // 用户相关
  login: '/auth/login',
  logout: '/auth/logout',
  register: '/auth/register',
  profile: '/auth/me',
  refresh: '/auth/refresh',
  wechatLogin: '/auth/wechat/login',
  bindPhone: '/auth/getPhoneNumber',
  bindManualPhone: '/auth/phone',

  // TODO 相关（示例模块）
  todos: '/todo',
  todoDetail: (id: string) => `/todo/${id}`,

  // Agent 相关
  agentsActive: '/agents/active',
  agentChat: (id: string) => `/agents/${id}/user-chat`,
  agentConversations: (id: string) => `/agents/${id}/conversations`,
  agentMessages: (id: string, conversationId: string) => `/agents/${id}/messages/${conversationId}`,

  // 商品（公开端点，复用 products 模块）
  productsActive: '/products/active',
  productsCategories: '/products/categories',
  productsRecommendations: '/products/recommendations',
  productDetail: (slug: string) => `/products/${slug}`,

  // 资讯内容（公开端点，复用 article 模块）
  articles: '/articles',
  articleDetail: (id: string) => `/articles/${id}`,
  articleComments: (id: string) => `/articles/${id}/comments`,
  articleCommentLike: (commentId: string) => `/articles/comments/${commentId}/like`,

  // 商城（地址/购物车/订单/支付）
  mallAddresses: '/mall/addresses',
  mallAddressDetail: (id: string) => `/mall/addresses/${id}`,
  mallCart: '/mall/cart',
  mallCartDetail: (id: string) => `/mall/cart/${id}`,
  mallOrders: '/mall/orders',
  mallOrderPreviewCoupons: '/mall/orders/preview-coupons',
  mallOrderDetail: (orderNo: string) => `/mall/orders/${orderNo}`,
  mallOrderBeauticianGuide: (orderNo: string) => `/mall/orders/${orderNo}/beautician-guide`,
  mallOrderClaim: (orderNo: string) => `/mall/orders/${orderNo}/claim`,
  mallOrderPrepay: (orderNo: string) => `/mall/orders/${orderNo}/prepay`,
  mallOrderConfirmReceipt: (orderNo: string) => `/mall/orders/${orderNo}/confirm-receipt`,
  mallOrderCancel: (orderNo: string) => `/mall/orders/${orderNo}/cancel`,
  mallOrderRefundRequest: (orderNo: string) => `/mall/orders/${orderNo}/refund-request`,
  mallCouponDetail: (token: string) => `/mall/coupons/${token}`,
  mallCouponRedeem: (token: string) => `/mall/coupons/${token}/redeem`,
  mallMyCoupons: '/mall/coupons',

  // 新人礼独立单元（公开预览 + 一键领取）
  mallWelcomeGiftActive: '/mall/welcome-gifts/active',
  mallWelcomeGiftClaim: (packId: string) => `/mall/welcome-gifts/${packId}/claim`,

  // 券发放反馈（CouponGrant 待领取；C2 契约见 coupongrant-c2-worker-spec.md，C1 落 mall REST）
  couponGrantPending: '/mall/coupon-grants/pending',
  couponGrantClaim: (grantId: string) => `/mall/coupon-grants/${grantId}/claim`,
  couponGrantDisplayed: (grantId: string) => `/mall/coupon-grants/${grantId}/displayed`,

  // 积分到账通知（券发放反馈二期 D2：营销发积分的到账确认弹窗，REST 壳同 coupon-grants）
  pointsNoticePending: '/mall/points-notices/pending',
  pointsNoticeDisplayed: (noticeId: string) => `/mall/points-notices/${noticeId}/displayed`,

  // 服务台（服务档案/授权设置/服务动态/行为埋点/偏好题目配置）
  serviceDeskProfile: '/service-desk/profile',
  serviceDeskPreferenceQuestions: '/service-desk/preference-questions',
  serviceDeskPreferences: '/service-desk/profile/preferences',
  serviceDeskSettings: '/service-desk/profile/settings',
  serviceDeskSummary: '/service-desk/summary',
  serviceDeskReminders: '/service-desk/reminders',
  serviceDeskRemindersRead: '/service-desk/reminders/read',
  serviceDeskTimeline: '/service-desk/timeline',
  eventsTrack: '/events/track',

  // 首页今日一句（护肤 tips 兜底池，登录态）
  homeTips: '/home/tips',

  // 积分商城（礼品/积分/兑换）
  gifts: '/gifts',
  pointsSummary: '/points/summary',
  pointsLedger: '/points/ledger',
  pointsRedeem: '/points/redeem',
  pointsRedeemOrders: '/points/redeem-orders',

  // 推荐有礼（推荐码/归因绑定）
  referralOverview: '/referral/overview',
  referralMyList: '/referral/my-referrals',
  referralBind: '/referral/bind',

  // 一物一码扫码旅程（品牌路由/验真/领取）
  itemcodeRoute: '/itemcode/code/route',
  itemcodeVerify: '/itemcode/code/verify',
  itemcodeClaim: '/itemcode/code/claim',
  itemcodeClaimOutcome: '/itemcode/code/claim/outcome',

  // 公域订单（抖音订单导入/订单号核销）
  externalOrders: '/mall/external-orders',
  externalOrderRedeem: '/mall/external-orders/redeem',

  // 渠道绑定与到店券（A-P3 门店线）
  channelStores: '/channel/stores',
  channelBinding: '/channel/binding',
  channelRebind: '/channel/binding/rebind',
  channelBindingSwitchNoticeAck: '/channel/binding/switch-notice/ack',
  channelCouponTemplates: '/channel/coupon-templates',
  channelCouponClaim: '/channel/coupons/claim',
  channelCouponDetail: (couponId: string) => `/channel/coupons/${couponId}`,
  channelCouponSelectStore: (couponId: string) => `/channel/coupons/${couponId}/select-store`,

  // 用户端服务目录（P1 展示层：公开只读）
  servicesCatalog: '/services/catalog',
  serviceDetail: (id: string) => `/services/${id}`,

  // 销售顾问 / 智能客服
  employees: '/employees',
  /** 客户专属顾问（分配式，advisor-assignment-plan Phase A） */
  advisor: '/employees/advisor',
  advisorRotate: '/employees/advisor/rotate',
  advisorPluginResult: '/employees/advisor/plugin-result',
  customerServiceEntry: '/customer-service/entry',
} as const

export default API_CONFIG
