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
