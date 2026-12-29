import { z } from 'zod';
import { CouponKindSchema } from './store-coupon.js';

// ============================================
// 新人礼独立单元 + 商城抵扣券（MALL_DISCOUNT）契约
// ============================================

export const CouponApplyScopeTypeSchema = z.enum(['ALL', 'CATEGORY', 'PRODUCT']);
export type CouponApplyScopeType = z.infer<typeof CouponApplyScopeTypeSchema>;

export const CouponValidityTypeSchema = z.enum(['RELATIVE_DAYS', 'FIXED_RANGE']);
export type CouponValidityType = z.infer<typeof CouponValidityTypeSchema>;

export const WelcomeGiftPackStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);
export type WelcomeGiftPackStatus = z.infer<typeof WelcomeGiftPackStatusSchema>;

export const WelcomeGiftEligibilityModeSchema = z.enum([
  'ONCE_EVER',
  'NO_PAID_ORDER',
  'REGISTERED_WITHIN_DAYS',
]);
export type WelcomeGiftEligibilityMode = z.infer<typeof WelcomeGiftEligibilityModeSchema>;

export const WELCOME_GIFT_ELIGIBILITY_META: Record<
  WelcomeGiftEligibilityMode,
  { label: string; description: string }
> = {
  ONCE_EVER: {
    label: '未领过即可领一次（含存量老客）',
    description: '每位用户终身可领一次该新人礼，不区分是否下过单',
  },
  NO_PAID_ORDER: {
    label: '未有过现金实付订单',
    description: '仅限从未产生现金实付单（实付 > 0 元）的用户领取',
  },
  REGISTERED_WITHIN_DAYS: {
    label: '新注册 N 天内',
    description: '仅限注册后指定天数内的新用户领取',
  },
};

export const WelcomeGiftClaimStatusSchema = z.enum([
  'ELIGIBLE',
  'CLAIMED',
  'INELIGIBLE',
  'PHONE_REQUIRED',
]);
export type WelcomeGiftClaimStatus = z.infer<typeof WelcomeGiftClaimStatusSchema>;

export const WelcomeGiftPackItemInputSchema = z.object({
  couponTemplateId: z.string().min(1, '请选择券模板'),
  quantity: z.number().int().min(1, '数量至少为 1').max(20, '单模板最多配 20 张').default(1),
  sort: z.number().int().default(0),
});
export type WelcomeGiftPackItemInput = z.infer<typeof WelcomeGiftPackItemInputSchema>;

const dateOrIsoNullable = z
  .union([z.date(), z.string().min(1)])
  .transform((v) => (v instanceof Date ? v : new Date(v)))
  .refine((d) => !Number.isNaN(d.getTime()), '时间格式不正确')
  .nullable()
  .optional();

export const CreateWelcomeGiftPackSchema = z
  .object({
    name: z.string().trim().min(1, '活动名称不能为空').max(60, '活动名称最多 60 字'),
    title: z.string().trim().min(1, '展示主标题不能为空').max(64, '主标题最多 64 字'),
    subtitle: z.string().trim().max(120, '副标题最多 120 字').nullable().optional(),
    coverImage: z.string().trim().max(500).nullable().optional(),
    status: WelcomeGiftPackStatusSchema.optional().default('DRAFT'),
    eligibilityMode: WelcomeGiftEligibilityModeSchema.optional().default('ONCE_EVER'),
    eligibilityDays: z
      .number()
      .int()
      .min(1, '注册天数需 ≥ 1')
      .max(3650, '注册天数需 ≤ 3650')
      .nullable()
      .optional(),
    requirePhone: z.boolean().optional().default(false),
    showHomePopup: z.boolean().optional().default(true),
    showHomeEntry: z.boolean().optional().default(true),
    startAt: dateOrIsoNullable,
    endAt: dateOrIsoNullable,
    items: z
      .array(WelcomeGiftPackItemInputSchema)
      .max(20, '单个新人礼最多配置 20 种券模板')
      .optional()
      .default([]),
  })
  .superRefine((v, ctx) => {
    if (
      v.eligibilityMode === 'REGISTERED_WITHIN_DAYS' &&
      (!v.eligibilityDays || v.eligibilityDays < 1)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['eligibilityDays'],
        message: '「新注册 N 天内」模式必须填写天数（≥ 1）',
      });
    }
    if (v.startAt && v.endAt && v.startAt >= v.endAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['endAt'],
        message: '结束时间必须晚于开始时间',
      });
    }
    if (v.status === 'ACTIVE' && (!v.items || v.items.length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['items'],
        message: '启用新人礼前请至少配置 1 张券模板',
      });
    }
    const ids = (v.items ?? []).map((i) => i.couponTemplateId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['items'],
        message: '同一券模板不可重复添加，请直接调整数量',
      });
    }
  });
export type CreateWelcomeGiftPackInput = z.infer<typeof CreateWelcomeGiftPackSchema>;

export const UpdateWelcomeGiftPackSchema = z
  .object({
    name: z.string().trim().min(1, '活动名称不能为空').max(60).optional(),
    title: z.string().trim().min(1, '展示主标题不能为空').max(64).optional(),
    subtitle: z.string().trim().max(120).nullable().optional(),
    coverImage: z.string().trim().max(500).nullable().optional(),
    status: WelcomeGiftPackStatusSchema.optional(),
    eligibilityMode: WelcomeGiftEligibilityModeSchema.optional(),
    eligibilityDays: z.number().int().min(1).max(3650).nullable().optional(),
    requirePhone: z.boolean().optional(),
    showHomePopup: z.boolean().optional(),
    showHomeEntry: z.boolean().optional(),
    startAt: dateOrIsoNullable,
    endAt: dateOrIsoNullable,
    items: z.array(WelcomeGiftPackItemInputSchema).max(20).optional(),
  })
  .superRefine((v, ctx) => {
    if (
      v.eligibilityMode === 'REGISTERED_WITHIN_DAYS' &&
      v.eligibilityDays !== undefined &&
      (!v.eligibilityDays || v.eligibilityDays < 1)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['eligibilityDays'],
        message: '「新注册 N 天内」模式必须填写天数（≥ 1）',
      });
    }
    if (v.startAt && v.endAt && v.startAt >= v.endAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['endAt'],
        message: '结束时间必须晚于开始时间',
      });
    }
    if (v.items) {
      const ids = v.items.map((i) => i.couponTemplateId);
      if (new Set(ids).size !== ids.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['items'],
          message: '同一券模板不可重复添加，请直接调整数量',
        });
      }
    }
  });
export type UpdateWelcomeGiftPackInput = z.infer<typeof UpdateWelcomeGiftPackSchema>;

export const ClaimWelcomeGiftInputSchema = z.object({
  source: z.string().trim().min(1).max(40).optional().default('DIRECT'),
});
export type ClaimWelcomeGiftInput = z.infer<typeof ClaimWelcomeGiftInputSchema>;

export const SelectStoreForCouponSchema = z
  .object({
    storeId: z.string().min(1, '请选择门店'),
  })
  .strict();
export type SelectStoreForCouponInput = z.infer<typeof SelectStoreForCouponSchema>;

export const PreviewOrderCouponsSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1, '商品ID不能为空'),
        quantity: z.number().int().min(1).max(99).default(1),
      }),
    )
    .min(1, '请至少选择一件商品')
    .max(10, '单次最多结算 10 种商品'),
});
export type PreviewOrderCouponsInput = z.infer<typeof PreviewOrderCouponsSchema>;

export const OrderRefundRequestStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']);
export type OrderRefundRequestStatus = z.infer<typeof OrderRefundRequestStatusSchema>;

export const CreateOrderRefundRequestSchema = z.object({
  reason: z.string().trim().min(1, '请选择或填写售后原因').max(80, '原因最多 80 字'),
  note: z.string().trim().max(300, '补充说明最多 300 字').optional(),
});
export type CreateOrderRefundRequestInput = z.infer<typeof CreateOrderRefundRequestSchema>;

export const RejectOrderRefundRequestSchema = z.object({
  rejectReason: z.string().trim().min(1, '请填写拒绝理由').max(200, '拒绝理由最多 200 字'),
});
export type RejectOrderRefundRequestInput = z.infer<typeof RejectOrderRefundRequestSchema>;

export const WelcomeGiftSkippedItemSchema = z.object({
  couponTemplateId: z.string(),
  templateName: z.string(),
  reason: z.string(),
});
export type WelcomeGiftSkippedItem = z.infer<typeof WelcomeGiftSkippedItemSchema>;

export const WelcomeGiftCouponSummarySchema = z.object({
  id: z.string(),
  token: z.string(),
  templateId: z.string(),
  kind: CouponKindSchema,
  couponName: z.string(),
  status: z.enum(['ISSUED', 'REDEEMED', 'EXPIRED']),
  expireAt: z.string(),
  validStartAt: z.string().nullable().optional(),
  discountFen: z.number().int().optional(),
  minOrderFen: z.number().int().optional(),
  displayPriceFen: z.number().int().optional(),
  applyScopeType: CouponApplyScopeTypeSchema.optional(),
  applyScopeSummary: z.string().nullable().optional(),
  firstProductSlug: z.string().nullable().optional(),
  productName: z.string().nullable().optional(),
  coverImage: z.string().nullable().optional(),
  serviceItemId: z.string().nullable().optional(),
  storeVisitOrderId: z.string().nullable().optional(),
});
export type WelcomeGiftCouponSummary = z.infer<typeof WelcomeGiftCouponSummarySchema>;
