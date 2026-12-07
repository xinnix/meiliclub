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

/** 门店列表查询：lat/lng 必须成对出现；q 搜名称/地址 */
export const ChannelStoreListQuerySchema = z
  .object({
    lat: latitude.optional(),
    lng: longitude.optional(),
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict()
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), {
    message: 'lat 与 lng 必须同时提供',
    path: ['lat'],
  });
export type ChannelStoreListQuery = z.infer<typeof ChannelStoreListQuerySchema>;

/** 换绑门店（12 个月内最多 2 次） */
export const RebindChannelBindingSchema = z
  .object({
    storeId: z.string().min(1),
  })
  .strict();
export type RebindChannelBindingInput = z.infer<typeof RebindChannelBindingSchema>;
