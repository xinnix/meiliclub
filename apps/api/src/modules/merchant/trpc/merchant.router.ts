import { z } from 'zod';
import { router, permissionProcedure, getMerchantService } from '../../../trpc/trpc';

// 与 store.router 同款 listQuery：dataProvider 标准路径传 {page, limit, where, orderBy}
const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

/**
 * 商户进件管理（admin）：台账、详情（脱敏）、查单同步、分账接收方配置。
 * 表单敏感字段在库内为 AES-GCM 密文，任何端点都不返回明文/密文——只给掩码视图。
 * service 经 trpc 全局持有器获取（main.ts 启动注入，与 points/employee 同款）。
 */
export const merchantRouter = router({
  getMany: permissionProcedure('merchant', 'read')
    .input(listQuerySchema)
    .query(async ({ input }) => {
      // where 翻译：applyState 直传；name contains → 主体名模糊（门店/经销商/商户简称）
      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      const nameWhere = where.name?.contains ?? (typeof where.name === 'string' ? where.name : '');
      const stateWhere = where.applyState?.equals ?? where.applyState;
      return getMerchantService().adminGetMany({
        page: input?.page,
        pageSize: input?.limit ?? input?.pageSize,
        search: typeof nameWhere === 'string' ? nameWhere : undefined,
        state: typeof stateWhere === 'string' ? stateWhere : undefined,
      });
    }),

  getOne: permissionProcedure('merchant', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ input }) => {
      return getMerchantService().adminGetOne(input.id);
    }),

  /** 手动触发查单同步（回调丢失兜底） */
  sync: permissionProcedure('merchant', 'manage')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getMerchantService().adminSync(input.id);
    }),

  /** 添加品牌（服务商）商户号为该特约商户的分账接收方 */
  addReceiver: permissionProcedure('merchant', 'manage')
    .input(
      z.object({
        id: z.string(),
        relationType: z
          .enum(['SERVICE_PROVIDER', 'HEADQUARTER', 'BRAND', 'DISTRIBUTOR', 'PARTNER'])
          .default('SERVICE_PROVIDER'),
      }),
    )
    .mutation(async ({ input }) => {
      return getMerchantService().adminAddReceiver(input.id, input.relationType);
    }),

  /** 服务商配置自检（台账页顶部提示用） */
  status: permissionProcedure('merchant', 'read').query(() => {
    return getMerchantService().wxSpReady();
  }),
});
