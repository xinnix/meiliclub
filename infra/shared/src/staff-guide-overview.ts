import { z } from 'zod';
import {
  GuideOverviewGuideSchema,
  GuideOverviewManagingGuideSchema,
} from './itemcode/open-mall-contract.js';

// ============================================
// 员工端经销商美导看板契约（item 103）
// GET /api/staff/guide-overview（聚合 + 本店健康快照合并）
// GET /api/staff/guide-overview/guides/:guideExtId（单美导穿透）
// 数据源：mono /open/mall/query/guide_overview + 本地 store_health_snapshots 最新可用日。
// ============================================

export const StaffGuideHealthSchema = z.object({
  totalScore: z.number().nullable(),
  grade: z.enum(['GREEN', 'YELLOW', 'RED', 'UNKNOWN']).nullable(), // 无快照 → null
});
export type StaffGuideHealth = z.infer<typeof StaffGuideHealthSchema>;

export const StaffGuideOverviewStoreSchema = z.object({
  storeExternalId: z.number().int(),
  storeName: z.string(),
  dealerId: z.number().int().nullable(),
  dealerName: z.string().nullable(),
  health: StaffGuideHealthSchema.nullable(), // 无快照 → null
  managingGuides: z.array(GuideOverviewManagingGuideSchema), // 原样透传 mono
  visitCount: z.number().int(),
  visited: z.boolean(),
  lastVisitAt: z.string().nullable(),
});
export type StaffGuideOverviewStore = z.infer<typeof StaffGuideOverviewStoreSchema>;

export const StaffGuideOverviewResponseSchema = z.object({
  scope: z.enum(['DEALER', 'HQ']),
  days: z.number().int(),
  dataDate: z.string(), // YYYY-MM-DD，UTC+8 今天
  summary: z.object({
    guideCount: z.number().int(),
    activeGuideCount: z.number().int(),
    storeCount: z.number().int(),
    visitedStoreCount: z.number().int(),
    visitRate: z.number().nullable(),
    redStoreCount: z.number().int(), // 门店健康 grade==='RED' 的门店数（无快照不计）
  }),
  guides: z.array(GuideOverviewGuideSchema),
  stores: z.array(StaffGuideOverviewStoreSchema),
});
export type StaffGuideOverviewResponse = z.infer<typeof StaffGuideOverviewResponseSchema>;

export const StaffGuideDetailResponseSchema = z.object({
  scope: z.enum(['DEALER', 'HQ']),
  days: z.number().int(),
  dataDate: z.string(),
  guide: GuideOverviewGuideSchema,
  stores: z.array(StaffGuideOverviewStoreSchema), // 该美导下辖（managingGuides 含该 guideExtId）的门店子集
});
export type StaffGuideDetailResponse = z.infer<typeof StaffGuideDetailResponseSchema>;

// ============================================
// item 113：下辖门店 & 美导下钻（含未绑定门店）
// GET /api/staff/guide-overview/stores（mono includeUnbound=true 全量有效门店 + 本地健康快照）
// PUT /api/staff/guide-overview/guides/:guideExtId/stores（替换美导管辖门店）
// PUT /api/staff/guide-overview/stores/:storeExternalId/guides（替换门店管辖美导）
// ============================================

/** 门店视图（下钻用：含未被美导绑定的门店，managingGuides 为空数组） */
export const StaffGuideStoresStoreSchema = StaffGuideOverviewStoreSchema;
export type StaffGuideStoresStore = z.infer<typeof StaffGuideStoresStoreSchema>;

export const StaffGuideStoresResponseSchema = z.object({
  scope: z.enum(['DEALER', 'HQ']),
  days: z.number().int(),
  dataDate: z.string(), // YYYY-MM-DD，UTC+8 今天
  healthDate: z.string().nullable(), // 最新健康快照日期；无快照 → null
  summary: z.object({
    guideCount: z.number().int(),
    activeGuideCount: z.number().int(),
    visitRate: z.number().nullable(),
    visitedStoreCount: z.number().int(), // mono summary 原值（按绑定门店口径）
    boundStoreCount: z.number().int(), // = mono summary.storeCount（被美导绑定的门店数）
    storeCount: z.number().int(), // = stores.length（辖区全部有效门店数）
    redStoreCount: z.number().int(), // stores 中 health.grade==='RED' 的数量
  }),
  guides: z.array(GuideOverviewGuideSchema), // 与 guide-overview.guides 一致（「指定美导」候选）
  stores: z.array(StaffGuideStoresStoreSchema),
});
export type StaffGuideStoresResponse = z.infer<typeof StaffGuideStoresResponseSchema>;

/** PUT /stores/:storeExternalId/guides 出参（PUT guide stores 复用 StaffGuideDetailResponse） */
export const StaffGuideStoresSaveResponseSchema = z.object({
  ok: z.literal(true),
  storeExternalId: z.number().int(),
  guideExtIds: z.array(z.number().int()),
});
export type StaffGuideStoresSaveResponse = z.infer<typeof StaffGuideStoresSaveResponseSchema>;
