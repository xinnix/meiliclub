import { z } from 'zod';

// ============================================
// 到店券（A-P3 / C2）—— 小程序领取与员工核销契约
//
// 券码方案（方案 §五 / §十-4 拍板）：静态 HMAC 短签
//   code  = HMAC_SHA256(secret, orderNo) 前 16 字节 hex（32 字符）
//   token = `${orderNo}.${code}`（订单号随码携带，员工端凭 token 反查订单）
// secret 走平台参数 COUPON_CODE_HMAC_SECRET（未配置回退 JWT_SECRET）。
//
// 实现用 WebCrypto（globalThis.crypto.subtle）：Node 22 与浏览器均内置，
// 避免 shared 包引入 node:crypto（小程序端也 import 本包）。
// ============================================

export const STORE_VISIT_CODE_SECRET_KEY = 'COUPON_CODE_HMAC_SECRET';
/** 券码 hex 长度（HMAC 前 16 字节） */
export const STORE_VISIT_CODE_HEX_LENGTH = 32;

const TOKEN_SEPARATOR = '.';
const ORDER_NO_PATTERN = /^[A-Za-z0-9]+$/;
const CODE_PATTERN = /^[0-9a-f]{32}$/;

/** 券型（对齐 schema.prisma enum CouponKind） */
export const CouponKindSchema = z.enum(['REDEEM', 'STORE_VISIT', 'MALL_DISCOUNT']);
export type CouponKind = z.infer<typeof CouponKindSchema>;

/** 到店券可领取门店范围（对齐 schema.prisma enum CouponStoreScopeType） */
export const CouponStoreScopeTypeSchema = z.enum(['ALL', 'LIST']);
export type CouponStoreScopeType = z.infer<typeof CouponStoreScopeTypeSchema>;

/** 订单履约方式（对齐 schema.prisma enum OrderFulfillType） */
export const OrderFulfillTypeSchema = z.enum(['MAIL', 'STORE_VISIT']);
export type OrderFulfillType = z.infer<typeof OrderFulfillTypeSchema>;

/** 领取到店券（用户端）：strict 拒绝未声明字段 */
export const ClaimStoreCouponSchema = z
  .object({
    templateId: z.string().min(1),
    storeId: z.string().min(1),
  })
  .strict();
export type ClaimStoreCouponInput = z.infer<typeof ClaimStoreCouponSchema>;

/** 员工核销到店单：无业务入参（订单 id 在路径），strict 空对象拒绝夹带字段 */
export const StaffFulfillOrderSchema = z.object({}).strict();
export type StaffFulfillOrderInput = z.infer<typeof StaffFulfillOrderSchema>;

interface WebCryptoLike {
  subtle: {
    importKey(
      format: string,
      keyData: Uint8Array,
      algorithm: { name: string; hash: string },
      extractable: boolean,
      usages: string[],
    ): Promise<unknown>;
    sign(algorithm: string, key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
  };
}

type TextEncoderCtor = new () => { encode(input?: string): Uint8Array };

/** 取 WebCrypto（Node 22 / 浏览器均内置；缺失时语义化报错） */
function getWebCrypto(): WebCryptoLike {
  const webcrypto = (globalThis as unknown as { crypto?: WebCryptoLike }).crypto;
  if (!webcrypto?.subtle) {
    throw new Error('当前运行环境不支持 WebCrypto，无法生成到店券码');
  }
  return webcrypto;
}

function encodeUtf8(text: string): Uint8Array {
  const TextEncoderImpl = (globalThis as unknown as { TextEncoder?: TextEncoderCtor }).TextEncoder;
  if (!TextEncoderImpl) throw new Error('当前运行环境不支持 TextEncoder');
  return new TextEncoderImpl().encode(text);
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const webcrypto = getWebCrypto();
  const key = await webcrypto.subtle.importKey(
    'raw',
    encodeUtf8(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await webcrypto.subtle.sign('HMAC', key, encodeUtf8(message));
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 券码 = HMAC_SHA256(secret, orderNo) 前 16 字节 hex（32 字符） */
export async function signStoreVisitCode(secret: string, orderNo: string): Promise<string> {
  if (!secret) throw new Error('到店券码密钥未配置');
  if (!ORDER_NO_PATTERN.test(orderNo)) throw new Error('订单号非法');
  return (await hmacSha256Hex(secret, orderNo)).slice(0, STORE_VISIT_CODE_HEX_LENGTH);
}

/** QR 内容：订单号 + 券码（员工端凭 token 反查订单） */
export function buildStoreVisitToken(orderNo: string, code: string): string {
  return `${orderNo}${TOKEN_SEPARATOR}${code}`;
}

/** 生成 QR 内容（token） */
export async function createStoreVisitToken(secret: string, orderNo: string): Promise<string> {
  return buildStoreVisitToken(orderNo, await signStoreVisitCode(secret, orderNo));
}

/** 解析 token（仅结构校验，不验签）：非法返回 null */
export function parseStoreVisitToken(token: string): { orderNo: string; code: string } | null {
  const index = token.indexOf(TOKEN_SEPARATOR);
  if (index <= 0 || index === token.length - 1) return null;
  if (token.indexOf(TOKEN_SEPARATOR, index + 1) !== -1) return null;
  const orderNo = token.slice(0, index);
  const code = token.slice(index + 1);
  if (!ORDER_NO_PATTERN.test(orderNo) || !CODE_PATTERN.test(code)) return null;
  return { orderNo, code };
}

/** 验签：合法返回 orderNo，否则 null（比较按位累积，避免短路时序差异） */
export async function verifyStoreVisitToken(secret: string, token: string): Promise<string | null> {
  if (!secret) return null;
  const parsed = parseStoreVisitToken(token);
  if (!parsed) return null;
  const expected = await signStoreVisitCode(secret, parsed.orderNo);
  if (expected.length !== parsed.code.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ parsed.code.charCodeAt(i);
  }
  return diff === 0 ? parsed.orderNo : null;
}

// ============================================
// 券发放反馈（CouponGrant，item 35）—— 发放四段式模板：
// 发放 Issue → 触达 Touch → 领取 Claim → 到账/使用。
// 营销策略 GRANT_COUPON 改「不领不入账」：券实例 userId=null，归属意图记在发放单，
// 用户领取（claim）时才绑 Coupon.claimedUserId。契约供 mall REST 用户端
// （/mall/coupon-grants/*）与 admin 发放记录列表共用；字段对齐 schema.prisma CouponGrant。
// ============================================

/** 发放单来源通道（v1 收 MARKETING / ADMIN_BATCH） */
export const CouponGrantSourceChannelSchema = z.enum(['MARKETING', 'ADMIN_BATCH']);
export type CouponGrantSourceChannel = z.infer<typeof CouponGrantSourceChannelSchema>;

/** 触达状态：PENDING 待触达 → POPPED 已弹窗 / NOTIFIED 已站外通知 → SKIPPED 用户关闭过 / CLAIMED / EXPIRED */
export const CouponGrantTouchStatusSchema = z.enum([
  'PENDING',
  'POPPED',
  'NOTIFIED',
  'SKIPPED',
  'CLAIMED',
  'EXPIRED',
]);
export type CouponGrantTouchStatus = z.infer<typeof CouponGrantTouchStatusSchema>;

/** 领取状态（admin 发放记录派生列；存量无发放单的在账券无领取语义，为 null） */
export const CouponGrantClaimStatusSchema = z.enum(['PENDING', 'CLAIMED', 'EXPIRED']);
export type CouponGrantClaimStatus = z.infer<typeof CouponGrantClaimStatusSchema>;

/** 待领取券摘要（grants.pending 列表项；后端已过滤未过期未领取） */
export const CouponGrantSummarySchema = z.object({
  grantId: z.string().min(1),
  kind: CouponKindSchema,
  templateName: z.string().min(1),
  productName: z.string().min(1),
  displayPriceFen: z.number().int(),
  coverImage: z.string().nullable(),
  /** ISO 时间串 */
  expireAt: z.string().min(1),
});
export type CouponGrantSummary = z.infer<typeof CouponGrantSummarySchema>;

/** GET /mall/coupon-grants/pending 输出（subscribeTmplId：订阅消息模板 id，settings 未配置时为 null） */
export const CouponGrantPendingOutputSchema = z.object({
  grants: z.array(CouponGrantSummarySchema),
  subscribeTmplId: z.string().min(1).nullable(),
});
export type CouponGrantPendingOutput = z.infer<typeof CouponGrantPendingOutputSchema>;

/** claim 入参：strict 拒绝未声明字段（REST 侧 grantId 在路径，schema 为契约事实） */
export const CouponGrantClaimInputSchema = z
  .object({
    grantId: z.string().min(1),
  })
  .strict();
export type CouponGrantClaimInput = z.infer<typeof CouponGrantClaimInputSchema>;

/** claim 输出：券摘要 + couponToken（REDEEM 卡「去使用」跳 redeem 页要带） */
export const CouponGrantClaimOutputSchema = CouponGrantSummarySchema.extend({
  couponId: z.string().min(1),
  couponToken: z.string().min(1),
  /** ISO 时间串 */
  claimedAt: z.string().min(1),
});
export type CouponGrantClaimOutput = z.infer<typeof CouponGrantClaimOutputSchema>;

/** 弹窗展示回执入参：strict（REST 侧 grantId 在路径，schema 为契约事实） */
export const CouponGrantDisplayedInputSchema = z
  .object({
    grantId: z.string().min(1),
  })
  .strict();
export type CouponGrantDisplayedInput = z.infer<typeof CouponGrantDisplayedInputSchema>;

/** admin 发放记录行新增字段（C3 列数据契约；存量旧券三字段均可为 null） */
export const CouponGrantAdminRowSchema = z.object({
  claimStatus: CouponGrantClaimStatusSchema.nullable(),
  claimedUserName: z.string().nullable(),
  touchStatus: CouponGrantTouchStatusSchema.nullable(),
});
export type CouponGrantAdminRow = z.infer<typeof CouponGrantAdminRowSchema>;

// ============================================
// admin 定向批量发券（ADMIN_BATCH，二期 item 43）—— grantBatch 契约。
// 单用户失败逐人跳过不整批失败；整批拒绝（模板不可用）由服务端抛错。
// ============================================

/** admin grantBatch 入参：单次上限 500，服务端去重去空 */
export const CouponGrantBatchInputSchema = z
  .object({
    templateId: z.string().min(1),
    userIds: z.array(z.string().min(1)).min(1).max(500),
  })
  .strict();
export type CouponGrantBatchInput = z.infer<typeof CouponGrantBatchInputSchema>;

/** grantBatch 单用户结果（couponToken 供成功后续追踪；failReason 标注跳过原因） */
export const CouponGrantBatchResultSchema = z.object({
  userId: z.string().min(1),
  ok: z.boolean(),
  couponToken: z.string().min(1).optional(),
  failReason: z.string().optional(),
  /** 该用户发放前已有未领取券（允许发放但提示运营） */
  hasPendingGrant: z.boolean().optional(),
});
export type CouponGrantBatchResult = z.infer<typeof CouponGrantBatchResultSchema>;

/** admin grantBatch 输出 */
export const CouponGrantBatchOutputSchema = z.object({
  results: z.array(CouponGrantBatchResultSchema),
  granted: z.number().int(),
  skipped: z.number().int(),
});
export type CouponGrantBatchOutput = z.infer<typeof CouponGrantBatchOutputSchema>;

// ============================================
// 积分到账通知（PointsNotice，二期 item 43）—— GRANT_POINTS 静默入账的
// 「到账弹窗」承接契约，供 mall REST 用户端（/mall/points-notices/*）共用。
// ============================================

/** 到账通知项（delta/reason 取关联积分流水；createdAt 为 ISO 时间串） */
export const PointsNoticeItemSchema = z.object({
  noticeId: z.string().min(1),
  delta: z.number().int(),
  reason: z.string().min(1),
  createdAt: z.string().min(1),
});
export type PointsNoticeItem = z.infer<typeof PointsNoticeItemSchema>;

/** GET /mall/points-notices/pending 输出（touchStatus=PENDING，创建时间倒序） */
export const PointsNoticePendingOutputSchema = z.object({
  notices: z.array(PointsNoticeItemSchema),
});
export type PointsNoticePendingOutput = z.infer<typeof PointsNoticePendingOutputSchema>;

/** 展示回执入参：strict 空对象拒绝夹带字段（REST 侧 noticeId 在路径） */
export const PointsNoticeDisplayedInputSchema = z.object({}).strict();
export type PointsNoticeDisplayedInput = z.infer<typeof PointsNoticeDisplayedInputSchema>;
