import { z } from 'zod';

/**
 * 罗丽芬一物一码中台开放通道（/open/mall/*）接口契约 —— 单一真理源。
 *
 * 消费方：
 *   - meiliclub（本仓）：签名客户端与字典同步的运行时校验、测试替身
 *   - luolifen-mono（~/code/luolifen-mono，另一会话）：开放接口实现的服务端校验
 *
 * 本文件只依赖 zod，可整文件拷贝到对方仓。改动契约必须两边同步提交
 * （开发总纲 §7.3「契约先行」）。设计出处：docs/itemcode-mall-plan.md §6.1/§6.2。
 *
 * 协议要点：
 *   - 服务端对服务端，唯一通道（铁律 2）
 *   - HMAC 签名：X-Sign = HMAC_SHA256(secret, appId + "\n" + timestamp + "\n"
 *     + nonce + "\n" + SHA256(rawBody))，hex 小写；无 body（GET）时对空串取 SHA256
 *   - 时间窗 ±5 分钟；nonce 10 分钟内不可重复
 *   - HTTP 状态码表达成败；错误 body 为 { error: { code, message } }
 *   - 凭据一品牌一套并绑定品牌：所有响应范围恒等于凭据品牌
 *   - updateTime 为中台 varchar 时间（'YYYY-MM-DD HH:mm:ss'），字典序即时间序
 *
 * 方向：主体是 商城 → 中台 的出站调用（字典 / 码）；另有一个反向通知
 * claim.revoked（中台 → 商城，退货撤销），走同一套签名协议、同一套凭据，
 * 由商城作为服务端验签（定制方案 §6.1「同一套签名的反向实现」）。
 * 商城入站防重放：时间窗 + eventId 幂等（nonce 对称校验随联调补齐）。
 */

// ============================================
// 签名协议常量
// ============================================

export const ITEMCODE_SIGN_HEADERS = {
  appId: 'X-App-Id',
  timestamp: 'X-Timestamp',
  nonce: 'X-Nonce',
  sign: 'X-Sign',
  /** 仅链路追踪用，不参与签名 */
  requestId: 'X-Request-Id',
} as const;

/** 时间戳允许偏差（秒），±5 分钟 */
export const SIGN_TIMESTAMP_WINDOW_SECONDS = 300;
/** nonce 防重放窗口（秒），10 分钟 */
export const SIGN_NONCE_TTL_SECONDS = 600;

/** 签名串拼接（域分隔用 \n）：appId + "\n" + timestamp + "\n" + nonce + "\n" + sha256Hex(rawBody) */
export function buildSignaturePayload(
  appId: string,
  timestamp: string,
  nonce: string,
  bodySha256Hex: string,
): string {
  return `${appId}\n${timestamp}\n${nonce}\n${bodySha256Hex}`;
}

// ============================================
// 通用错误码
// ============================================

/** 401 签名/凭据类错误码 */
export const AUTH_ERROR_CODES = [
  'SIGN_INVALID',
  'SIGN_EXPIRED',
  'NONCE_REUSED',
  'UNKNOWN_APP_ID',
] as const;
/** 409 业务冲突码（code.claim） */
export const CLAIM_CONFLICT_CODES = [
  'CLAIMED_BY_OTHER',
  'ALREADY_SOLD',
  'EXPIRED',
  'QUALITY_ISSUE',
] as const;
/** 403 品牌不匹配：凭据品牌 ≠ 码的品牌 */
export const BRAND_MISMATCH_CODE = 'BRAND_MISMATCH';

export const ErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBodySchema>;

// ============================================
// 字典条目（dict.dealers / dict.experts / dict.products）
//
// 真理源在一物一码；本仓只做缓存。字段名与中台实体对齐，坐标在契约层
// 归一为 lat/lng（中台存储是 [lat, lng] simple-array，由实现方解析）。
// ============================================

/** 中台 updateTime 的固定格式（varchar，字典序可比） */
export const SOURCE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
export const sourceTimeSchema = z.string().regex(SOURCE_TIME_PATTERN);

export const DealerDictSchema = z.object({
  /** 一物一码 dealer_dealer.id（自增主键，同步键） */
  externalId: z.number().int().positive(),
  dealerCode: z.string().nullable(),
  name: z.string(),
  /** 总部 / 地区 / 门店（外部字典，不枚举化） */
  level: z.string(),
  /** 代理品牌 id 列表 */
  brandIds: z.array(z.number().int()),
  /** 是否门店（true → 商城侧映射为 Store；false → Dealer） */
  isStore: z.boolean(),
  parentExternalId: z.number().int().nullable(),
  phone: z.string().nullable(),
  contact: z.string().nullable(),
  province: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  /** 启用状态（中台 status：1 启用 / 0 停用，以实现方枚举为准透传） */
  status: z.string(),
  updateTime: sourceTimeSchema,
  /** 企微部门 id（组织人员主数据收口 P0；未回填时不带，向后兼容） */
  wecomDeptId: z.string().optional(),
});
export type DealerDict = z.infer<typeof DealerDictSchema>;

export const ExpertDictSchema = z.object({
  /** 一物一码 user_expert.id */
  externalId: z.number().int().positive(),
  /** 美容师编号（中台唯一） */
  salerCode: z.string().nullable(),
  name: z.string(),
  phone: z.string().nullable(),
  /** 所属门店（中台 dealerId，指向 isStore=true 的经销商行） */
  dealerExternalId: z.number().int().nullable(),
  storeName: z.string().nullable(),
  status: z.string(),
  updateTime: sourceTimeSchema,
  /** 人员主档ID（= user_expert.personId；为空/未回填时不带，向后兼容） */
  personExtId: z.number().int().positive().optional(),
  /** 企微成员 userid（组织人员主数据收口 P0；未回填时不带，向后兼容） */
  wecomUserid: z.string().optional(),
});
export type ExpertDict = z.infer<typeof ExpertDictSchema>;

export const ProductDictSchema = z.object({
  /** 一物一码 product_product.id */
  externalId: z.number().int().positive(),
  /** 货号（券规则按货号配的关键字，可空） */
  catNumber: z.string().nullable(),
  /** 正品码与产线关联号 */
  productno: z.string().nullable(),
  name: z.string(),
  brandId: z.number().int(),
  brandName: z.string().nullable(),
  status: z.string(),
  /** 售价（分；中台 product_product.price 原样，中台 admin 提交时 ×100 存储——商城积分/上架 priceFen 均按分消费，勿再 ×100） */
  price: z.number(),
  buyPoint: z.number().int(),
  salePoint: z.number().int(),
  isEcommerce: z.boolean(),
  mainImage: z.string().nullable(),
  updateTime: sourceTimeSchema,
});
export type ProductDict = z.infer<typeof ProductDictSchema>;

// ============================================
// 字典分页（增量游标协议）
//
// 排序恒为 (updateTime asc, id asc)；过滤条件：
//   updateTime > updatedSince OR (updateTime = updatedSince AND id > cursorId)
// 客户端以最后一行的 (updateTime, id) 作为下一页游标，hasMore=false 结束。
// 不带 updatedSince 即全量遍历（每晚校对用），排序不变。
// ============================================

export const DictQuerySchema = z.object({
  /** 增量起点（含平手-break 语义见上），全量遍历时省略 */
  updatedSince: sourceTimeSchema.optional(),
  cursorId: z.number().int().optional(),
  pageSize: z.number().int().min(1).max(500).optional(),
});
export type DictQuery = z.infer<typeof DictQuerySchema>;

export function makeDictPageSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    hasMore: z.boolean(),
  });
}

export const DealersPageSchema = makeDictPageSchema(DealerDictSchema);
export const ExpertsPageSchema = makeDictPageSchema(ExpertDictSchema);
export const ProductsPageSchema = makeDictPageSchema(ProductDictSchema);
export type DealersPage = z.infer<typeof DealersPageSchema>;
export type ExpertsPage = z.infer<typeof ExpertsPageSchema>;
export type ProductsPage = z.infer<typeof ProductsPageSchema>;

/** 字典端点路径（相对 /open/mall 前缀） */
export const DICT_ENDPOINTS = {
  dealers: '/open/mall/dict/dealers',
  experts: '/open/mall/dict/experts',
  products: '/open/mall/dict/products',
} as const;
export type DictType = keyof typeof DICT_ENDPOINTS;
export const DICT_TYPES: DictType[] = ['dealers', 'experts', 'products'];

// ============================================
// 码相关（code.inspect / code.verify / code.claim / code.claim.get）
//
// inspect 只解密查品牌，不写验真流水（枢纽品牌路由用）；
// verify 写验真流水并触发窜货预警；claim 核销（先核销后发分，铁律 3）。
//
// code 字段语义（与现有 /app/ verifyCode 一致）：码链接
// `https://yima.luolifen.cn/verify/{segment}` 路径末段 segment —— AES 加密后的
// base64url 密文段。中台侧收到后先 decryptCode 再查码；响应里的 code 是解密明码。
// ============================================

/** 示例密文段（base64url 形态，仅示意；请求侧 code 一律传密文段） */
export const EXAMPLE_CODE_SEGMENT = 'Xk9fT2dBcHBfU2VnbWVudF9GMTIzNDU2Nzg5MGFiY2RlZg';

export const InspectRequestSchema = z.object({
  /** 码链接路径末段（密文 base64url），中台解密后查品牌 */
  code: z.string().min(1),
});
export type InspectRequest = z.infer<typeof InspectRequestSchema>;

export const InspectResultSchema = z.object({
  brandId: z.number().int(),
  brandName: z.string(),
});
export type InspectResult = z.infer<typeof InspectResultSchema>;

export const VerifyRequestSchema = z.object({
  /** 码链接路径末段（密文 base64url） */
  code: z.string().min(1),
  /** 验真坐标（可空，窜货预警用） */
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
});
export type VerifyRequest = z.infer<typeof VerifyRequestSchema>;

/** 验真结果（核心字段钉死；实现方可附加字段，客户端忽略未知字段） */
export const VerifyResultSchema = z.object({
  code: z.string(),
  productId: z.number().int().nullable(),
  productName: z.string().nullable(),
  brandId: z.number().int(),
  brandName: z.string().nullable(),
  verifyTime: sourceTimeSchema,
  /** 是否可领取与不可领取原因（冲突码，可空） */
  canClaim: z.boolean(),
  claimBlockReason: z.string().nullable(),
  buyPoint: z.number().int(),
  salePoint: z.number().int(),
  activeBuyPoint: z.number().int(),
  activeSalePoint: z.number().int(),
  isInActive: z.boolean(),
  isSold: z.boolean(),
  isQualityIssue: z.boolean(),
  isEcommerce: z.boolean(),
  currentDealerId: z.number().int().nullable(),
  currentDealerName: z.string().nullable(),
  batchNo: z.string().nullable(),
  /** 批次检测报告（验真页展示） */
  inspectionReports: z.array(z.string()),
});
export type VerifyResult = z.infer<typeof VerifyResultSchema>;

/** 核销请求。claimRequestId 是幂等键：同码重复请求返回同一 claimId */
export const ClaimRequestSchema = z.object({
  /** 码链接路径末段（密文 base64url） */
  code: z.string().min(1),
  /** 商城生成的幂等键（uuid），重试时复用 */
  claimRequestId: z.string().min(8),
  /** 商城用户的不透明 id */
  memberRef: z.string().min(1),
  phone: z.string().min(1),
  /** 顾客绑定美容师在中台的外部 id（可空） */
  boundExpertExternalId: z.number().int().nullable().optional(),
});
export type ClaimRequest = z.infer<typeof ClaimRequestSchema>;

/** 美容师销售积分应发明细（随核销结果带回，商城按凭证入账） */
export const ExpertBonusSchema = z.object({
  expertExternalId: z.number().int(),
  phone: z.string(),
  amount: z.number().int(),
  voucherId: z.string(),
});
export type ExpertBonus = z.infer<typeof ExpertBonusSchema>;

export const ClaimResultSchema = z.object({
  claimId: z.string(),
  brandId: z.number().int(),
  /** 本次入账积分 */
  points: z.number().int(),
  /** 码关联产品 id（2026-12-01 契约补字段——商城按自有类别倍率对售价计算积分，此积分数额仅作对账） */
  productId: z.number().int().nullable(),
  soldAt: sourceTimeSchema.nullable(),
  expertBonus: ExpertBonusSchema.nullable(),
  /** 码当前所在经销商/门店（mono dealer_dealer.id；商城作扫码绑店解析，不入账口径） */
  currentDealerId: z.number().int().nullable(),
  /** 货是否已进店（false=在经销商/转运中，商城不绑店） */
  isInStore: z.boolean(),
});
export type ClaimResult = z.infer<typeof ClaimResultSchema>;

export const ClaimQuerySchema = z
  .object({
    claimRequestId: z.string().optional(),
    claimId: z.string().optional(),
  })
  .refine((v) => Boolean(v.claimRequestId || v.claimId), 'claimRequestId 与 claimId 至少一个');

export const ClaimStatusSchema = z.object({
  claimId: z.string(),
  /** 已核销 / 已撤销（退货回收） */
  status: z.enum(['CLAIMED', 'REVOKED']),
  points: z.number().int(),
  /** 码关联产品 id（2026-12-01 契约补字段，补发路径按它算商城侧积分） */
  productId: z.number().int().nullable(),
  claimRequestId: z.string().nullable(),
  memberRef: z.string().nullable(),
  phone: z.string().nullable(),
  claimedAt: sourceTimeSchema.nullable(),
  revokedAt: sourceTimeSchema.nullable(),
  revokeReason: z.string().nullable(),
});
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>;

/** 码端点路径 */
export const CODE_ENDPOINTS = {
  inspect: '/open/mall/code/inspect',
  verify: '/open/mall/code/verify',
  claim: '/open/mall/code/claim',
  claimGet: '/open/mall/code/claim.get',
} as const;

// ============================================
// 反向通知：claim.revoked（中台 → 商城，退货撤销积分）
//
// 中台发件箱投递（定制方案 §6.4：先落库再投递，退避重试 7 次后进死信），
// 商城 REST 端点接收。签名协议与出站一致，由商城验签；时间窗 ±5 分钟。
// 商城按 eventId 幂等：重复投递直接返回 200（首个非重放请求处理）。
// 商城处理：先写收件箱再扣回积分——允许扣成负数（2026-11-30 拍板 N6），
// 幂等键用 eventId；找不到对应核销流水时返回 200 并在收件箱记录错误终态，
// 避免无意义重试。
// ============================================

export const ClaimRevokedEventSchema = z.object({
  /** 事件唯一 id（中台发件箱生成，商城按此幂等） */
  eventId: z.string().min(1),
  /** 中台核销记录 id（对应 code.claim 返回的 claimId） */
  claimId: z.string().min(1),
  /** 码链接路径末段（密文 base64url，同请求侧 code） */
  code: z.string().min(1),
  /** 核销时的商城用户不透明 id（可空：会员端老路径领取的行无此值） */
  memberRef: z.string().nullable(),
  /** 核销时的手机号 */
  phone: z.string().nullable(),
  /** 当时核销入账的积分 */
  points: z.number().int(),
  /** 撤销原因（退货单号等，可空） */
  revokeReason: z.string().nullable(),
  /** 撤销发生时间（中台时间） */
  occurredAt: sourceTimeSchema,
});
export type ClaimRevokedEvent = z.infer<typeof ClaimRevokedEventSchema>;

/** 商城侧入站端点（商城 REST 全局前缀 api；一物一码按 CODE_ENDPOINTS 同款签名调用） */
export const MALL_NOTIFY_ENDPOINTS = {
  claimRevoked: '/api/itemcode/open/claim-revoked',
  /** B-P1 D1：货事件收件箱（与 luolifen-mono D3 发件箱对齐） */
  itemcodeEvents: '/api/open/itemcode/events',
} as const;

// ============================================
// 员工企微通知统一推送（meiliclub → mono 开放写入端点）
//
// 背景：企微「1 + N」分层架构下，多品牌共享的集团员工自建应用归 luolifen-mono，
// 各品牌商城通知中心在 NOTIFY_WECOM_DELIVERY_MODE=mono 时通过本端点由集团应用统一推送。
// 方向：meiliclub → luolifen-mono，沿用开放通道签名头/凭据/错误约定。
// scope = write:staff_notify（中文标签「员工企微通知推送」）。两仓同步维护。
// ============================================

export const NOTIFY_STAFF_WECOM_ENDPOINT = '/open/mall/notify/staff-wecom';
export const NOTIFY_STAFF_WECOM_SCOPE = 'write:staff_notify';

export const NotifyStaffWecomRequestSchema = z.object({
  wecomUserId: z.string().trim().min(1).max(128),
  msgType: z.enum(['template_card', 'text']).default('template_card'),
  title: z.string().trim().min(1).max(128),
  body: z.string().trim().min(1).max(1024),
  appid: z.string().trim().min(1).max(64).optional(),
  page: z.string().trim().max(256).optional(),
  brandId: z.number().int().positive().optional(),
  brandName: z.string().trim().max(32).optional(),
  avatarUrl: z.string().trim().url().max(1024).optional(),
  dedupeKey: z.string().trim().max(128).optional(),
});
export type NotifyStaffWecomRequest = z.infer<typeof NotifyStaffWecomRequestSchema>;

export const NotifyStaffWecomResponseSchema = z.object({
  status: z.enum(['SENT', 'SKIPPED', 'FAILED']),
  error: z.string().max(500).optional(),
});
export type NotifyStaffWecomResponse = z.infer<typeof NotifyStaffWecomResponseSchema>;

export const EXAMPLE_NOTIFY_STAFF_WECOM_REQUEST: NotifyStaffWecomRequest = {
  wecomUserId: 'zhangxl',
  msgType: 'template_card',
  title: '新顾客绑定',
  body: '顾客「小美」已绑定为您的新顾客（滨江店）',
  appid: 'wx379969ae538733fc',
  page: 'pages/customer/detail?id=user_1',
  brandId: 1,
  brandName: '美丽俱乐部',
  avatarUrl: 'https://cdn.example.com/images/contact-avatar/a.jpg',
  dedupeKey: 'STAFF.BEAUTICIAN_BOUND:evt_1',
};

export const EXAMPLE_NOTIFY_STAFF_WECOM_RESPONSE: NotifyStaffWecomResponse = {
  status: 'SENT',
};

// ============================================
// 员工端企微身份绑定写回（meiliclub → mono 开放写入端点）
//
// 背景：企微 OAuth2 授权页（snsapi_privateinfo）整体收在 meiliclub 端：
// start/callback/结果页均由 meiliclub 提供，授权拿到 userid + mobile 后在
// 本地匹配 Employee / StoreStaff，再通过本端点把身份写回 mono 人员主档。
// 方向：meiliclub → luolifen-mono，沿用开放通道签名头/凭据/错误约定。
// 请求 { wecomUserId, mobile, matchedExpertId?, matchedGuideId? }
// 响应 { ok, personId?, staffId?, matchedBy?, reason? }；ok=false 时 reason 为
// 契约枚举（业务失败仍返回 HTTP 200，由调用方映射页面文案）。
// scope = write:person_bind（中文标签「企微身份绑定写回」）。
// 两仓同步维护。
// ============================================

export const STAFF_BIND_WECOM_IDENTITY_ENDPOINT = '/open/mall/staff/bind_wecom_identity';
export const STAFF_BIND_WECOM_IDENTITY_SCOPE = 'write:person_bind';

export const STAFF_BIND_WECOM_IDENTITY_REASONS = [
  'INVALID_INPUT',
  'NO_PERSON_MATCH',
  'MULTIPLE_PERSON',
  'SHARED_PHONE',
  'WECOM_BOUND_OTHER',
  'STAFF_DISABLED',
  'CONFLICT',
] as const;
export type StaffBindWecomIdentityReason = (typeof STAFF_BIND_WECOM_IDENTITY_REASONS)[number];
export const StaffBindWecomIdentityReasonSchema = z.enum(STAFF_BIND_WECOM_IDENTITY_REASONS);

export const StaffBindWecomIdentityRequestSchema = z.object({
  /** 企微成员 userid（非 openid） */
  wecomUserId: z
    .string()
    .max(128, 'wecomUserId 过长')
    .refine((v) => v.trim().length > 0, 'wecomUserId 不能为空'),
  /** 规范化 11 位大陆手机号（授权拿到的手机号，或本地员工手机号兜底） */
  mobile: z
    .string()
    .max(32, 'mobile 过长')
    .refine((v) => v.trim().length > 0, 'mobile 不能为空'),
  /** 本地匹配到的一物一码美容师 user_expert.id（唯一且 isActive 才带） */
  matchedExpertId: z.number().int().positive().optional(),
  /** 本地匹配到的美导 user_guide.id（meiliclub 无本地美导表时省略） */
  matchedGuideId: z.number().int().positive().optional(),
});
export type StaffBindWecomIdentityRequest = z.infer<typeof StaffBindWecomIdentityRequestSchema>;

export const StaffBindWecomIdentityResponseSchema = z.object({
  ok: z.boolean(),
  /** 匹配到的人员主档 base_person.id */
  personId: z.number().int().positive().optional(),
  /** 匹配到的员工 staff_staff.id */
  staffId: z.number().int().positive().optional(),
  /** mono 侧匹配依据（实现方枚举，透传展示/排障用） */
  matchedBy: z.string().optional(),
  /** ok=false 时的失败原因 */
  reason: StaffBindWecomIdentityReasonSchema.optional(),
});
export type StaffBindWecomIdentityResponse = z.infer<typeof StaffBindWecomIdentityResponseSchema>;

export const EXAMPLE_STAFF_BIND_WECOM_IDENTITY_REQUEST: StaffBindWecomIdentityRequest = {
  wecomUserId: 'zhangxl',
  mobile: '13800000001',
  matchedExpertId: 301,
};

export const EXAMPLE_STAFF_BIND_WECOM_IDENTITY_RESPONSE: StaffBindWecomIdentityResponse = {
  ok: true,
  personId: 9001,
  staffId: 12,
  matchedBy: 'expert_id',
};

// ============================================
// 示例数据（测试替身 / 契约测试 / 对方仓实现参考）
// 由 admin-nav.spec 同款思路守护：open-mall-contract.spec 校验示例恒过 schema。
// ============================================

export const EXAMPLE_DEALERS_PAGE: DealersPage = {
  items: [
    {
      externalId: 12,
      dealerCode: 'D0012',
      name: '罗丽芬华东总部',
      level: '总部',
      brandIds: [1],
      isStore: false,
      parentExternalId: null,
      phone: '0571-88888888',
      contact: '陈经理',
      province: '浙江省',
      city: '杭州市',
      district: '滨江区',
      latitude: 30.2084,
      longitude: 120.21079,
      status: '1',
      updateTime: '2026-11-28 10:00:00',
    },
    {
      externalId: 88,
      dealerCode: 'S0088',
      name: '罗丽芬滨江银泰店',
      level: '门店',
      brandIds: [1],
      isStore: true,
      parentExternalId: 12,
      phone: '0571-66666666',
      contact: null,
      province: '浙江省',
      city: '杭州市',
      district: '滨江区',
      latitude: 30.195,
      longitude: 120.211,
      status: '1',
      updateTime: '2026-11-28 10:00:00',
    },
  ],
  hasMore: false,
};

export const EXAMPLE_EXPERTS_PAGE: ExpertsPage = {
  items: [
    {
      externalId: 301,
      salerCode: 'MD0301',
      name: '王小丽',
      phone: '13800000001',
      dealerExternalId: 88,
      storeName: '罗丽芬滨江银泰店',
      status: '1',
      updateTime: '2026-11-28 10:05:00',
    },
  ],
  hasMore: false,
};

export const EXAMPLE_PRODUCTS_PAGE: ProductsPage = {
  items: [
    {
      externalId: 501,
      catNumber: 'LLF-2026-001',
      productno: 'P2026001',
      name: '罗丽芬焕颜精华液 30ml',
      brandId: 1,
      brandName: '罗丽芬',
      status: '1',
      price: 29900,
      buyPoint: 100,
      salePoint: 20,
      isEcommerce: true,
      mainImage: 'https://cdn.example.com/p501.jpg',
      updateTime: '2026-11-28 10:10:00',
    },
  ],
  hasMore: false,
};

export const EXAMPLE_INSPECT_RESULT: InspectResult = { brandId: 1, brandName: '罗丽芬' };

export const EXAMPLE_VERIFY_RESULT: VerifyResult = {
  code: 'LLF2026000100123456',
  productId: 501,
  productName: '罗丽芬焕颜精华液 30ml',
  brandId: 1,
  brandName: '罗丽芬',
  verifyTime: '2026-11-28 12:00:00',
  canClaim: true,
  claimBlockReason: null,
  buyPoint: 100,
  salePoint: 20,
  activeBuyPoint: 100,
  activeSalePoint: 20,
  isInActive: false,
  isSold: false,
  isQualityIssue: false,
  isEcommerce: true,
  currentDealerId: 88,
  currentDealerName: '罗丽芬滨江银泰店',
  batchNo: 'B20261101',
  inspectionReports: ['https://report.example.com/b20261101.pdf'],
};

export const EXAMPLE_CLAIM_REQUEST: ClaimRequest = {
  code: EXAMPLE_CODE_SEGMENT,
  claimRequestId: '9f1c2a34-5b6d-4e7f-8a90-1b2c3d4e5f60',
  memberRef: 'usr_01HXQ8P3ZK',
  phone: '13800000000',
  boundExpertExternalId: 301,
};

/** 退货撤销通知示例（中台 → 商城） */
export const EXAMPLE_CLAIM_REVOKED_EVENT: ClaimRevokedEvent = {
  eventId: 'evt_20261130120000001',
  claimId: 'claim_0001a',
  code: EXAMPLE_CODE_SEGMENT,
  memberRef: 'usr_01HXQ8P3ZK',
  phone: '13800000000',
  points: 100,
  revokeReason: '退货单 RT202611300012',
  occurredAt: '2026-11-30 12:30:00',
};

export const EXAMPLE_CLAIM_RESULT: ClaimResult = {
  claimId: 'claim_0001a',
  brandId: 1,
  points: 100,
  productId: 501,
  soldAt: '2026-11-28 12:00:05',
  expertBonus: {
    expertExternalId: 301,
    phone: '13800000001',
    amount: 20,
    voucherId: 'v_9901',
  },
  currentDealerId: 88,
  isInStore: true,
};

export const EXAMPLE_CLAIM_CONFLICT: ErrorBody = {
  error: { code: 'CLAIMED_BY_OTHER', message: '该码已被其他会员领取' },
};

export const EXAMPLE_CLAIM_STATUS: ClaimStatus = {
  claimId: 'claim_0001a',
  status: 'CLAIMED',
  points: 100,
  productId: 501,
  claimRequestId: '9f1c2a34-5b6d-4e7f-8a90-1b2c3d4e5f60',
  memberRef: 'usr_01HXQ8P3ZK',
  phone: '13800000000',
  claimedAt: '2026-11-28 12:00:05',
  revokedAt: null,
  revokeReason: null,
};

// ============================================
// 员工端 M1 追加契约(2026-12-01,拆分方案 §3/§5;自 mono 侧同步,两边同步提交)
//   - 只读查询端点 /open/mall/query/*(操作人 staffUserId 必填,范围由服务端解析)
//   - 员工票 /app/staff/ticket(员工 token,非签名通道;验签方为美丽俱乐部)
//   - 一物一码 → 商城的事件类型(发件箱投递到 /api/open/itemcode/events)
// ============================================

/** 403 范围类错误码:操作人范围外查询或凭据作用域未授权 */
export const QUERY_ERROR_CODES = ['SCOPE_DENIED', 'SCOPE_NOT_FOUND'] as const;

/** 只读查询端点路径（完整路径，与 DICT/CODE 端点同惯例；调用方 baseUrl + path 直接拼） */
export const QUERY_ENDPOINTS = {
  inventory: '/open/mall/query/inventory',
  transfers: '/open/mall/query/transfers',
  performance: '/open/mall/query/performance',
  overview: '/open/mall/query/overview',
  products: '/open/mall/query/products',
  /** M3-C 顾客活动（按手机号查扫码/售出/业绩摘要；两仓 open_mall_contract 同步维护） */
  customer_activity: '/open/mall/query/customer_activity',
  /** 门店健康度 mono 域指标（meiliclub 每日快照拉取；两仓同步维护，形状冻结于 shared/store-health.ts） */
  store_metrics: '/open/mall/query/store_metrics',
  /** 经销商美导巡店看板（item 103；两仓同步维护） */
  guide_overview: '/open/mall/query/guide_overview',
  /** 美导服务门店只读查询（item 124，2026-12-23；与 meiliclub shared 同步维护） */
  guide_stores: '/open/mall/query/guide_stores',
} as const;
export type QueryType = keyof typeof QUERY_ENDPOINTS;

/**
 * 开放通道 scope 全量黄金清单（与 mono server/src/modules/mall/open_error.ts 的
 * OPEN_SCOPES 同源，顺序逐项一致）。改任一边须同步另一边并在两边 spec 同步改黄金清单。
 */
export const OPEN_MALL_SCOPES = [
  'dict:read',
  'code:inspect',
  'code:verify',
  'code:claim',
  'query:inventory',
  'query:transfers',
  'query:performance',
  'query:overview',
  'query:products',
  'query:customer_activity',
  'query:store_metrics',
  'query:guide_overview',
  'query:guide_stores',
  'staff:ticket',
  'write:guide_stores',
  'write:person_bind',
  'write:staff_notify',
] as const;

/** 只读查询端点对应的作用域值(open_app_credential.scopes) */
export const QUERY_SCOPES: Record<QueryType, string> = {
  inventory: 'query:inventory',
  transfers: 'query:transfers',
  performance: 'query:performance',
  overview: 'query:overview',
  products: 'query:products',
  customer_activity: 'query:customer_activity',
  store_metrics: 'query:store_metrics',
  guide_overview: 'query:guide_overview',
  guide_stores: 'query:guide_stores',
};

/** 员工票作用域与签名域分离前缀(验签密钥 = appSecret + '|' + STAFF_TICKET_KEY_SUFFIX) */
export const STAFF_TICKET_SCOPE = 'staff:ticket';
export const STAFF_TICKET_KEY_SUFFIX = 'staff-ticket:v1';
export const STAFF_TICKET_TTL_SECONDS = 120;

// ============================================
// 员工票换会话 401 错误码(2026-12-11 生产加固)
// 401 body = { message, errorCode };errorCode 供员工端区分重试/降级与运维诊断
// ============================================

/** 员工票换会话 401 错误码 */
export const STAFF_TICKET_ERROR_CODES = [
  /** 商城侧未配置 ITEMCODE 凭据设置 */
  'EXCHANGE_NOT_CONFIGURED',
  /** 票已过期(含跨机时钟偏移超窗) */
  'TICKET_EXPIRED',
  /** 签名/载荷不合法或 aud 不符 */
  'TICKET_INVALID',
  /** jti 已使用(单次票重复兑换) */
  'TICKET_REUSED',
  /** 员工已停用(中台侧标停) */
  'ACCOUNT_DISABLED',
] as const;
export type StaffTicketErrorCode = (typeof STAFF_TICKET_ERROR_CODES)[number];

/** 一物一码 → 商城事件类型(M1 货事件 8 条 + M3-R 顾客类事件 5 条 + D5-A 员工积分;与 mono open_mall_contract 拷贝同步) */
export const OUTBOX_EVENT_TYPES = {
  TRANSFER_DISPATCHED: 'transfer.dispatched',
  TRANSFER_CONFIRMED: 'transfer.confirmed',
  TRANSFER_NEAR_AUTO_CONFIRM: 'transfer.near_auto_confirm',
  TRANSFER_REVOKED: 'transfer.revoked',
  TRANSFER_EXCEPTION_REPORTED: 'transfer.exception_reported',
  TRANSFER_EXCEPTION_RESOLVED: 'transfer.exception_resolved',
  RETURN_REGISTERED: 'return.registered',
  STOCK_WARNING_CREATED: 'stock.warning_created',
  // ─── M3-R 顾客类事件(2026-12-08;mono 侧 OUTBOX_PAYLOAD_CONTRACT 契约键表 SSOT)───
  CUSTOMER_POINTS_CLAIMED: 'customer.points_claimed',
  CUSTOMER_POINTS_CLAIMED_FIRST: 'customer.points_claimed_first',
  PERFORMANCE_REGISTERED: 'performance.registered',
  PERFORMANCE_WINDOW_EXPIRING: 'performance.window_expiring',
  STAFF_DEACTIVATED: 'staff.deactivated',
  // ─── D5-A 员工积分事件(2026-12-09;契约键表见 mono OUTBOX_PAYLOAD_CONTRACT)───
  STAFF_POINTS_CHANGED: 'staff.points_changed',
  // ─── 组织人员主数据收口 P1(2026-12-31;Mono 唯一真理源，投影推送商城)───
  ORG_PROJECTION: 'org.projection',
} as const;
export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[keyof typeof OUTBOX_EVENT_TYPES];

/**
 * M3-R 顾客类事件载荷契约键表（两仓 SSOT，一字不差——mono open_mall_contract
 * OUTBOX_PAYLOAD_CONTRACT 同表维护；商城收件箱校验与 mono emit 守卫都引用它）。
 *
 * | 事件键 | payload 声明键 |
 * |---|---|
 * | customer.points_claimed | brandId, phone, isFirst(boolean), productId, productName, dealerExternalId(number), dealerPath(number[]) |
 * | customer.points_claimed_first | 同上（仅首次额外发一条，同事务） |
 * | performance.registered | brandId, guidePhone, guideExtId?(number), productId, productName, amountFen?(number), periodLabel?, dealerExternalId(number), dealerPath(number[]) |
 * | performance.window_expiring | 同 registered + expiryDate(yyyy-MM-dd) |
 * | staff.deactivated | brandId, phone, staffExtId?(number), personExtId?(number), expertExtIds?(number[]), wecomUserids?(string[])（staffExtId 可选；staffExtId / personExtId / expertExtIds 非空 / wecomUserids 非空 至少一项） |
 * | org.projection | revision(string), generatedAt(string), full(boolean), members(成员数组，见 org-projection.ts) |
 *
 * 手机号红线：payload/DB 可存；任务 payload（copilot_tasks）与 LLM 上下文剥明文 phone。
 */
export const CUSTOMER_EVENT_PAYLOAD_CONTRACT: Record<string, readonly string[]> = {
  [OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED]: [
    'brandId',
    'phone',
    'isFirst',
    'productId',
    'productName',
    'dealerExternalId',
    'dealerPath',
  ],
  [OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST]: [
    'brandId',
    'phone',
    'isFirst',
    'productId',
    'productName',
    'dealerExternalId',
    'dealerPath',
  ],
  [OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED]: [
    'brandId',
    'guidePhone',
    'guideExtId',
    'productId',
    'productName',
    'amountFen',
    'periodLabel',
    'dealerExternalId',
    'dealerPath',
  ],
  [OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING]: [
    'brandId',
    'guidePhone',
    'guideExtId',
    'productId',
    'productName',
    'amountFen',
    'periodLabel',
    'dealerExternalId',
    'dealerPath',
    'expiryDate',
    // M4-C：码值随事件进任务 payload（copilot_tasks），staffapp 任务详情跳业绩登记页预填
    'codeValue',
  ],
  // 2026-12-31 扩展可选键（旧载荷无这些键仍合法）；staffExtId 亦可选（纯 admin/expert 无 staff_staff
  // 的离职事件不带）：personExtId=base_person.id；expertExtIds=user_expert.id[] → StoreStaff.externalId；
  // wecomUserids → Employee.wecomUserid。身份键至少一项：staffExtId / personExtId /
  // expertExtIds 非空 / wecomUserids 非空（全无判非法进死信）。
  [OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED]: [
    'brandId',
    'staffExtId',
    'phone',
    'personExtId',
    'expertExtIds',
    'wecomUserids',
  ],
  // 2026-12-31 组织人员主数据投影（P1；成员字段见 @meiliclub/shared OrgProjectionPayloadSchema）
  [OUTBOX_EVENT_TYPES.ORG_PROJECTION]: ['revision', 'generatedAt', 'full', 'members'],
};

/** 员工票载荷(拆分方案 §3.2;商城侧验签后换会话) */
export const StaffTicketPayloadSchema = z.object({
  v: z.literal(1),
  iss: z.string(),
  aud: z.string(),
  jti: z.string(),
  iat: z.number().int(),
  exp: z.number().int(),
  brand: z.object({ id: z.number().int(), name: z.string() }),
  staff: z.object({
    extId: z.number().int(),
    adminExtId: z.number().int().nullable(),
    name: z.string(),
    phone: z.string().nullable(),
    /** 企微成员 userid（企微内 wx.qy.login 换票时签发；旧票无此字段，可选） */
    qywxUserId: z.string().min(1).optional(),
    /** 人员主档ID（= staff_staff.personId；为空/未回填时不带，向后兼容） */
    personExtId: z.number().int().positive().optional(),
  }),
  org: z.object({
    dealerId: z.number().int(),
    name: z.string(),
    isStore: z.boolean(),
    path: z.array(z.number().int()),
  }),
  roles: z.array(z.string()),
  identities: z.array(z.object({ type: z.enum(['guide', 'expert']), extId: z.number().int() })),
  scope: z.enum(['HQ', 'DEALER', 'STORE', 'SELF']),
});
export type StaffTicketPayload = z.infer<typeof StaffTicketPayloadSchema>;

/** 员工范围类只读查询入参(GET query 归一后走此 schema;范围类参数一律忽略,服务端解析) */
export const StaffQuerySchema = z.object({
  /** 操作人小程序用户ID(staff_staff.id,必填) */
  staffUserId: z.coerce.number().int().positive(),
  /** 可选:指定范围内经销商(仅 HQ/DEALER 可看下级,越权报 SCOPE_DENIED) */
  dealerId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  /** 分页上限 200 */
  size: z.coerce.number().int().min(1).max(200).default(20),
  /** 时间窗(含头含尾,ISO 字符串;performance 用) */
  timeFrom: z.string().optional(),
  timeTo: z.string().optional(),
  /** 关键字(产品名/货号/单号模糊) */
  keyword: z.string().max(64).optional(),
});
export type StaffQuery = z.infer<typeof StaffQuerySchema>;

/**
 * M3-C 顾客活动查询入参（GET /open/mall/query/customer_activity）：
 * 操作人 staffUserId + 顾客手机号（真实号码，签名通道传输，不进 LLM 上下文——
 * 商城侧由服务端按 customerId 解析后调用，工具入参只有 customerId）。
 */
export const CustomerActivityQuerySchema = StaffQuerySchema.extend({
  /** 顾客手机号（必填；商城服务端解析注入，模型侧永不可见） */
  phone: z.string().min(7).max(20),
});
export type CustomerActivityQuery = z.infer<typeof CustomerActivityQuerySchema>;

/** 顾客活动行（扫码/售出/业绩三源并轨，时间倒序分页） */
export const CustomerActivityRowSchema = z.object({
  /** scan=扫码领分（会员端）/ sold=售出核销 / performance=美导业绩登记 */
  kind: z.enum(['scan', 'sold', 'performance']),
  /** 码值明文（签名通道可带；商城出口打码为尾 4 位） */
  codeValue: z.string().nullable(),
  productName: z.string().nullable(),
  dealerName: z.string().nullable(),
  /** 扫码入账积分（scan 行有值，其余 null） */
  points: z.number().int().nullable(),
  /** 事件时间 ISO（scan=领取时刻 / sold=售出时刻 / performance=登记时刻） */
  soldAt: z.string().nullable(),
  /** 核销渠道 mall=商城 member=会员端（scan 行有值，其余 null） */
  channel: z.string().nullable(),
  /** 退货标记（sold 行有值：1=已退） */
  returnStatus: z.number().int().nullable(),
});
export type CustomerActivityRow = z.infer<typeof CustomerActivityRowSchema>;

// ============================================
// 经销商美导巡店看板（item 103，GET /open/mall/query/guide_overview）
// 数据源 mono：user_guide（归属 dealerId）、user_guide_store（美导下辖门店）、
// guide_store_visit（巡店签到）。meiliclub 侧合并本地门店健康快照出员工端响应。
// ============================================

/** GET query 布尔归一：兼容 true/false 布尔与字符串 'true'/'false'（其余交给 z.boolean 拒绝） */
const QueryBooleanSchema = z.preprocess(
  (v) => (v === 'true' ? true : v === 'false' ? false : v),
  z.boolean(),
);

export const GuideOverviewQuerySchema = z.object({
  staffUserId: z.coerce.number().int().positive(),
  days: z.coerce.number().int().min(1).max(90).default(30),
  /** 仅 HQ 可用：下钻到某个经销商子树；DEALER 传范围外 dealerId 报 SCOPE_DENIED */
  dealerId: z.coerce.number().int().positive().optional(),
  /**
   * item 113：true 时 stores 返回本辖区全部有效门店（含未被美导绑定的店，
   * 未绑定门店 managingGuides=[]）；guides 与 summary 口径不变（summary.storeCount
   * 仍为被美导绑定的门店数）。缺省/false 行为不变。
   */
  includeUnbound: QueryBooleanSchema.optional(),
});

export const GuideOverviewGuideSchema = z.object({
  guideExtId: z.number().int(),
  name: z.string(),
  guideCode: z.string().nullable(),
  phoneTail: z.string().nullable(),
  status: z.number().int().nullable(),
  ownerType: z.enum(['DEALER', 'HQ']),
  dealerId: z.number().int().nullable(),
  dealerName: z.string().nullable(),
  storeCount: z.number().int(),
  visitedStoreCount: z.number().int(),
  visitRate: z.number().nullable(), // 0..1，4 位小数；分母 0 → null
  lastVisitAt: z.string().nullable(), // ISO
});

export const GuideOverviewManagingGuideSchema = z.object({
  guideExtId: z.number().int(),
  name: z.string(),
  ownerType: z.enum(['DEALER', 'HQ']),
  visited: z.boolean(),
  lastVisitAt: z.string().nullable(),
});

export const GuideOverviewStoreSchema = z.object({
  storeExtId: z.number().int(),
  name: z.string(),
  dealerId: z.number().int().nullable(),
  dealerName: z.string().nullable(),
  managingGuides: z.array(GuideOverviewManagingGuideSchema),
  visitCount: z.number().int(),
  visited: z.boolean(),
  lastVisitAt: z.string().nullable(),
});

export const GuideOverviewResponseSchema = z.object({
  days: z.number().int(),
  generatedAt: z.string(),
  summary: z.object({
    guideCount: z.number().int(),
    activeGuideCount: z.number().int(),
    storeCount: z.number().int(),
    visitedStoreCount: z.number().int(),
    visitRate: z.number().nullable(),
  }),
  guides: z.array(GuideOverviewGuideSchema),
  stores: z.array(GuideOverviewStoreSchema),
});
export type GuideOverviewResponse = z.infer<typeof GuideOverviewResponseSchema>;

export const EXAMPLE_GUIDE_OVERVIEW_RESPONSE: GuideOverviewResponse = {
  days: 30,
  generatedAt: '2026-12-20T02:00:00.000Z',
  summary: {
    guideCount: 1,
    activeGuideCount: 1,
    storeCount: 1,
    visitedStoreCount: 1,
    visitRate: 1,
  },
  guides: [
    {
      guideExtId: 301,
      name: '王小丽',
      guideCode: 'MD0301',
      phoneTail: '0001',
      status: 1,
      ownerType: 'DEALER',
      dealerId: 55,
      dealerName: '罗丽芬华东经销商',
      storeCount: 1,
      visitedStoreCount: 1,
      visitRate: 1,
      lastVisitAt: '2026-12-19T09:30:00.000Z',
    },
  ],
  stores: [
    {
      storeExtId: 88,
      name: '罗丽芬滨江银泰店',
      dealerId: 55,
      dealerName: '罗丽芬华东经销商',
      managingGuides: [
        {
          guideExtId: 301,
          name: '王小丽',
          ownerType: 'DEALER',
          visited: true,
          lastVisitAt: '2026-12-19T09:30:00.000Z',
        },
      ],
      visitCount: 1,
      visited: true,
      lastVisitAt: '2026-12-19T09:30:00.000Z',
    },
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// 美导服务门店只读查询（item 124，2026-12-23；GET /open/mall/query/guide_stores，
// 与 meiliclub 侧 infra/shared/src/itemcode/open-mall-contract.ts 一字不差同步）
//
// 管理端只读（Admin 无员工 staff 票）：凭据 scope=query:guide_stores 即授权，
// 不要求 staffUserId，按 HQ 视角返回全量：存活美导（未删除）与其有效下辖门店
// （isStore=1 未删除）；无绑定门店的美导仍返回且 storeCount=0。
// 过滤：
//   - dealerId：按美导归属经销商子树过滤（口径同 guide_overview 的
//     resolveOwnerDealerId：归属指向门店行时向上取非门店经销商；总部行 ownerType=HQ），
//     不存在的 dealerId → 403 SCOPE_DENIED；
//   - keyword：模糊匹配美导姓名/编号或下辖门店名（命中门店名时保留该美导完整下辖列表）。
// ─────────────────────────────────────────────────────────────────────────────

export const GuideStoresQuerySchema = z.object({
  /** 可选：按美导归属经销商子树过滤（HQ 视角下钻，口径同 GuideOverviewQuerySchema 的 dealerId） */
  dealerId: z.coerce.number().int().positive().optional(),
  /** 可选：美导姓名/编号/门店名模糊 */
  keyword: z.string().max(64).optional(),
});
export type GuideStoresQuery = z.infer<typeof GuideStoresQuerySchema>;

export const GuideStoresStoreSchema = z.object({
  storeExtId: z.number().int(), // dealer_dealer.id (isStore=1 未删)
  name: z.string(),
  dealerId: z.number().int().nullable(), // 门店上级经销商 id（parentId 对应非门店行，缺失可 null）
  dealerName: z.string().nullable(),
});

export const GuideStoresGuideSchema = z.object({
  guideExtId: z.number().int(), // user_guide.id
  name: z.string(),
  guideCode: z.string().nullable(),
  phoneTail: z.string().nullable(), // 手机号后 4 位（脱敏）
  status: z.number().int().nullable(),
  ownerType: z.enum(['DEALER', 'HQ']), // dealerId=总部行 → HQ
  dealerId: z.number().int().nullable(),
  dealerName: z.string().nullable(),
  storeCount: z.number().int(),
  stores: z.array(GuideStoresStoreSchema),
});

export const GuideStoresResponseSchema = z.object({
  generatedAt: z.string(), // ISO
  guides: z.array(GuideStoresGuideSchema),
});
export type GuideStoresResponse = z.infer<typeof GuideStoresResponseSchema>;

/** 美导服务门店响应示例（契约测试守护恒过 GuideStoresResponseSchema） */
export const EXAMPLE_GUIDE_STORES_RESPONSE: GuideStoresResponse = {
  generatedAt: '2026-12-23T02:00:00.000Z',
  guides: [
    {
      guideExtId: 11,
      name: '张美导',
      guideCode: 'G0001',
      phoneTail: '8000',
      status: 1,
      ownerType: 'DEALER',
      dealerId: 25,
      dealerName: '杭州地区经销',
      storeCount: 2,
      stores: [
        {
          storeExtId: 88,
          name: '滨江银泰店',
          dealerId: 25,
          dealerName: '杭州地区经销',
        },
        {
          storeExtId: 89,
          name: '西湖文化广场店',
          dealerId: 25,
          dealerName: '杭州地区经销',
        },
      ],
    },
    {
      guideExtId: 12,
      name: '总部美导',
      guideCode: null,
      phoneTail: null,
      status: 1,
      ownerType: 'HQ',
      dealerId: 1,
      dealerName: '总部',
      storeCount: 0,
      stores: [],
    },
  ],
};

// ============================================
// 美导下辖门店调整写接口（item 113）
// POST /open/mall/guide/set_stores（美导 → 管辖门店）
// POST /open/mall/guide/set_guides（门店 → 管辖美导）
// scope=write:guide_stores；替换语义（删旧插新去重），越权 403 SCOPE_DENIED，
// 无效实体 422 INVALID_PARAM。两仓同步维护。
// ============================================

export const OPEN_WRITE_ENDPOINTS = {
  guide_set_stores: '/open/mall/guide/set_stores',
  guide_set_guides: '/open/mall/guide/set_guides',
} as const;
export type OpenWriteEndpoint = keyof typeof OPEN_WRITE_ENDPOINTS;

/** 写端点对应的作用域值(open_app_credential.scopes，中文标签「美导下辖门店调整」) */
export const OPEN_WRITE_SCOPES: Record<OpenWriteEndpoint, string> = {
  guide_set_stores: 'write:guide_stores',
  guide_set_guides: 'write:guide_stores',
};

export const GuideSetStoresRequestSchema = z.object({
  /** 操作人小程序用户ID（staff_staff.id） */
  staffUserId: z.coerce.number().int().positive(),
  /** 目标美导 user_guide.id */
  guideExtId: z.coerce.number().int().positive(),
  /** 替换后的下辖门店 dealer_dealer.id 列表（服务端按升序去重返回） */
  storeExtIds: z.array(z.number().int().nonnegative()),
});
export type GuideSetStoresRequest = z.infer<typeof GuideSetStoresRequestSchema>;

export const GuideSetStoresResponseSchema = z.object({
  ok: z.literal(true),
  guideExtId: z.number().int(),
  storeExtIds: z.array(z.number().int()),
});
export type GuideSetStoresResponse = z.infer<typeof GuideSetStoresResponseSchema>;

export const GuideSetGuidesRequestSchema = z.object({
  /** 操作人小程序用户ID（staff_staff.id） */
  staffUserId: z.coerce.number().int().positive(),
  /** 目标门店 dealer_dealer.id */
  storeExtId: z.coerce.number().int().positive(),
  /** 替换后的管辖美导 user_guide.id 列表 */
  guideExtIds: z.array(z.number().int().nonnegative()),
});
export type GuideSetGuidesRequest = z.infer<typeof GuideSetGuidesRequestSchema>;

export const GuideSetGuidesResponseSchema = z.object({
  ok: z.literal(true),
  storeExtId: z.number().int(),
  guideExtIds: z.array(z.number().int()),
});
export type GuideSetGuidesResponse = z.infer<typeof GuideSetGuidesResponseSchema>;

/** 员工票固定验签向量(与 mono 侧签票互为镜像的测试锚点) */
export const EXAMPLE_STAFF_TICKET_PAYLOAD: StaffTicketPayload = {
  v: 1,
  iss: 'luolifen-itemcode',
  aud: 'app_luolifen_club',
  jti: '0e1f2a3b-4c5d-6e7f-8a90-1b2c3d4e5f60',
  iat: 1767200000,
  exp: 1767200120,
  brand: { id: 1, name: '罗丽芬' },
  staff: { extId: 12, adminExtId: 34, name: '张小丽', phone: '13800000001' },
  org: {
    dealerId: 88,
    name: '罗丽芬滨江银泰店',
    isStore: true,
    path: [1, 55, 88],
  },
  roles: ['店长'],
  identities: [{ type: 'expert', extId: 301 }],
  scope: 'STORE',
};

// ============================================
// 人员主档增量对账（组织人员主数据收口 P0）
//
// 口径：Mono 是组织/人员唯一真理源，personExtId 是跨系统主键，wecomUserid 只作身份属性。
// 方向：meiliclub → luolifen-mono，签名通道 GET + query；分页拉取 person_map 增量，
// 本地只补空（person_ext_id / wecom_userid），不覆盖本地字段，冲突进人工清单不猜。
// 接口未上线/未配置时客户端调用方安全跳过并记日志。两仓同步维护。
// ============================================

export const PERSON_MAP_ENDPOINT = '/open/mall/query/person_map';

export const PersonMapQuerySchema = z.object({
  /** 增量起点（可选；ISO 或 'YYYY-MM-DD HH:mm:ss'，取上次成功同步的 serverTime） */
  since: z.string().max(64).optional(),
  /** 上一页的 nextCursor（不透明游标，首页省略） */
  cursor: z.string().max(256).optional(),
  /** 每页条数（1–500，默认 200） */
  limit: z.number().int().min(1).max(500).optional(),
});
export type PersonMapQuery = z.infer<typeof PersonMapQuerySchema>;

export const PersonMapItemSchema = z.object({
  /** 人员主档 base_person.id（跨系统主键 personExtId） */
  personId: z.number().int().positive(),
  /** 姓名（mono 恒为 string；兼容旧数据 null） */
  personName: z.string().nullable(),
  phone: z.string().nullable(),
  wecomUserid: z.string().nullable(),
  /** 企微 userid 列表（可选；一行人员可能绑定多个企微身份） */
  wecomUserids: z.array(z.string()).optional(),
  /** 关联的一物一码美容师 user_expert.id */
  expertIds: z.array(z.number().int()),
  /** 关联的美导 user_guide.id（本期仅解析保留） */
  guideIds: z.array(z.number().int()),
  /** 关联的员工 staff_staff.id */
  staffIds: z.array(z.number().int()),
  /** 关联的 base_user.id（本期仅解析保留） */
  baseUserIds: z.array(z.number().int()),
  /** 人员状态（mono 实际为数字：1 在职 / 0 离职 / 2 已合并；兼容字符串透传） */
  status: z.union([z.string(), z.number()]).nullable(),
  /** 已合并到的人员主档 id（非空 = 该行已合并，不再作为写入来源） */
  mergedIntoId: z.number().int().positive().nullable(),
  /** 源端最后更新时间（ISO 或 'YYYY-MM-DD HH:mm:ss'） */
  updatedAt: z.string(),
});
export type PersonMapItem = z.infer<typeof PersonMapItemSchema>;

export const PersonMapPageSchema = z.object({
  /** 契约版本（mono 实际返回 1；可选向后兼容） */
  version: z.number().optional(),
  items: z.array(PersonMapItemSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  /** 服务端时间（可作下次增量 since 起点；可选向后兼容） */
  serverTime: z.string().optional(),
});
export type PersonMapPage = z.infer<typeof PersonMapPageSchema>;

export const EXAMPLE_PERSON_MAP_PAGE: PersonMapPage = {
  version: 1,
  items: [
    {
      personId: 9001,
      personName: '王小丽',
      phone: '13800000001',
      wecomUserid: 'wangxl',
      wecomUserids: ['wangxl'],
      expertIds: [301],
      guideIds: [],
      staffIds: [12],
      baseUserIds: [34],
      status: 1,
      mergedIntoId: null,
      updatedAt: '2026-12-31 10:00:00',
    },
  ],
  nextCursor: null,
  hasMore: false,
  serverTime: '2026-12-31 10:00:00',
};
