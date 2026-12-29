import { z } from 'zod';

// ============================================
// 渠道绑定（A-P3 渠道地基）—— 小程序 REST 入参契约
// 拒绝未声明字段（strict）：分页/坐标之外的 query 一律 400，防止静默忽略。
// ============================================

// query 值来自 HTTP 字符串：显式拒绝空串（z.coerce.number('') 会静默变 0）
const latitude = z
  .string()
  .trim()
  .min(1, '纬度不能为空')
  .transform(Number)
  .pipe(z.number().min(-90).max(90));
const longitude = z
  .string()
  .trim()
  .min(1, '经度不能为空')
  .transform(Number)
  .pipe(z.number().min(-180).max(180));

/** 门店列表查询：lat/lng 必须成对出现；q 搜名称/地址；serviceItemId 限该服务适用门店 */
export const ChannelStoreListQuerySchema = z
  .object({
    lat: latitude.optional(),
    lng: longitude.optional(),
    q: z.string().trim().max(100).optional(),
    serviceItemId: z.string().trim().min(1).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict()
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), {
    message: 'lat 与 lng 必须同时提供',
    path: ['lat'],
  });
export type ChannelStoreListQuery = z.infer<typeof ChannelStoreListQuerySchema>;

/**
 * 可领到店券列表查询：serviceItemId = 测肤到店项目（SkinServiceItem）id。
 * 带参时只返回映射到该项目的 ACTIVE 到店券；无匹配由前端回落默认列表。
 */
export const ChannelCouponTemplateListQuerySchema = z
  .object({
    serviceItemId: z.string().trim().min(1, '服务项目不能为空').optional(),
  })
  .strict();
export type ChannelCouponTemplateListQuery = z.infer<typeof ChannelCouponTemplateListQuerySchema>;

/** 换绑门店（12 个月内最多 2 次） */
export const RebindChannelBindingSchema = z
  .object({
    storeId: z.string().min(1),
  })
  .strict();
export type RebindChannelBindingInput = z.infer<typeof RebindChannelBindingSchema>;

// ============================================
// 小程序「我的绑定」出参契约（GET /channel/binding，channel-binding.service getMine 视图）
// ============================================

/** 顾问/美容师企微投递形态（与 index.ts AdvisorDelivery 同构） */
export const ChannelBeauticianDeliverySchema = z.object({
  mode: z.enum(['PLUGIN', 'QR']),
  configId: z.string().optional(),
  qrUrl: z.string().optional(),
  buttonText: z.string(),
});
export type ChannelBeauticianDelivery = z.infer<typeof ChannelBeauticianDeliverySchema>;

/** 绑定内的美容师：avatar/title 透传配对 Employee（未配对两字段为 null） */
export const ChannelStoreStaffViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  avatar: z.string().nullable(),
  title: z.string().nullable(),
  /** 配对的企微成员 ID（未配对为 null；用于前端 AdvisorCell 审计回告） */
  employeeId: z.string().nullable().optional(),
});
export type ChannelStoreStaffView = z.infer<typeof ChannelStoreStaffViewSchema>;

/** 门店绑定的企微活码 */
export const ChannelLiveCodeViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  qrUrl: z.string().nullable(),
  status: z.string(),
});
export type ChannelLiveCodeView = z.infer<typeof ChannelLiveCodeViewSchema>;

export const ChannelStoreViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  liveCode: ChannelLiveCodeViewSchema.nullable(),
});
export type ChannelStoreView = z.infer<typeof ChannelStoreViewSchema>;

export const ChannelBindingViewSchema = z.object({
  id: z.string(),
  storeId: z.string().nullable(),
  storeStaffId: z.string().nullable(),
  dealerExternalId: z.number().nullable(),
  source: z.string(),
  status: z.string(),
  /** REST JSON 序列化后的 ISO 时刻 */
  createdAt: z.string(),
  /** 是否已确认加该美容师企微好友（false = 归属继承待加企微或无美容师） */
  staffWecomAdded: z.boolean().optional(),
  staffWecomAddedAt: z.string().nullable().optional(),
  /** 已绑定美容师但未加企微时的个人投递信息（PLUGIN/QR；未配对或失败时为 null） */
  staffDelivery: ChannelBeauticianDeliverySchema.nullable().optional(),
  store: ChannelStoreViewSchema.nullable(),
  storeStaff: ChannelStoreStaffViewSchema.nullable(),
});
export type ChannelBindingView = z.infer<typeof ChannelBindingViewSchema>;

export const ChannelBindingResultSchema = z.object({
  binding: ChannelBindingViewSchema.nullable(),
  /** 12 个月内剩余换绑次数 */
  remainingRebinds: z.number().int(),
});
export type ChannelBindingResult = z.infer<typeof ChannelBindingResultSchema>;

// ============================================
// 购后引导加美容师企微出参契约（GET /mall/orders/:orderNo/beautician-guide）
// ============================================

export const OrderBeauticianGuideStaffSchema = z.object({
  id: z.string(),
  name: z.string(),
  avatar: z.string().nullable(),
  title: z.string().nullable(),
  employeeId: z.string().nullable().optional(),
});
export type OrderBeauticianGuideStaff = z.infer<typeof OrderBeauticianGuideStaffSchema>;

export const OrderBeauticianGuideResponseSchema = z.object({
  /** 是否需要展示加企微引导卡片 */
  shouldGuide: z.boolean(),
  /** 是否已确认加该美容师企微好友 */
  alreadyAdded: z.boolean(),
  /** 引导目标类型：STAFF=指定美容师个人企微 / STORE=门店活码兜底 / null=不引导 */
  targetType: z.enum(['STAFF', 'STORE']).nullable(),
  storeName: z.string().nullable(),
  staff: OrderBeauticianGuideStaffSchema.nullable(),
  delivery: ChannelBeauticianDeliverySchema.nullable(),
});
export type OrderBeauticianGuideResponse = z.infer<typeof OrderBeauticianGuideResponseSchema>;

// ============================================
// 渠道管理端（C4 admin）—— 代客换绑 / 美容师配对 / 员工手机号维护
// ============================================

/** 绑定来源（对齐 schema.prisma enum ChannelBindingSource） */
export const ChannelBindingSourceSchema = z.enum([
  'STORE_CLAIM',
  'WECOM_ADD',
  'MIGRATION',
  'ADMIN',
  'ITEMCODE_SCAN',
  'REFERRAL_SHARE',
]);
export type ChannelBindingSource = z.infer<typeof ChannelBindingSourceSchema>;

/** 绑定状态（对齐 schema.prisma enum ChannelBindingStatus） */
export const ChannelBindingStatusSchema = z.enum(['ACTIVE', 'REPLACED', 'ENDED']);
export type ChannelBindingStatus = z.infer<typeof ChannelBindingStatusSchema>;

/** 代客换绑：admin 代顾客换店，语义与限次校验和顾客自助换绑一致（来源记 ADMIN） */
export const AdminRebindChannelBindingSchema = z
  .object({
    userId: z.string().min(1),
    storeId: z.string().min(1),
  })
  .strict();
export type AdminRebindChannelBindingInput = z.infer<typeof AdminRebindChannelBindingSchema>;

/** 美容师 ↔ 企微成员手工指认/改配 */
export const AssignStoreStaffPairingSchema = z
  .object({
    staffId: z.string().min(1),
    employeeId: z.string().min(1),
  })
  .strict();
export type AssignStoreStaffPairingInput = z.infer<typeof AssignStoreStaffPairingSchema>;

/** 员工手机号手工维护（配对钥匙；null = 清空） */
export const UpdateEmployeePhoneSchema = z
  .object({
    employeeId: z.string().min(1),
    phone: z.string().trim().min(5).max(32).nullable(),
  })
  .strict();
export type UpdateEmployeePhoneInput = z.infer<typeof UpdateEmployeePhoneSchema>;
