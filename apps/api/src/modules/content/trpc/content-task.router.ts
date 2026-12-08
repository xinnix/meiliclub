import { z } from 'zod';
import {
  ContentTaskDispatchStaffScopeSchema,
  CreateContentTaskSchema,
  GenerateContentTopicsInputSchema,
  SendContentToMomentInputSchema,
  UpdateContentTaskSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { getContentTaskService } from '../../../trpc/trpc';

const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

/**
 * 内容任务（F10 P2）：CRUD + 生成/选题/转草稿/分发同步。
 * 状态流转只走动作（generateCopy/sendToMoment/syncDistribution），不经 update 直改状态机。
 * 红线：sendToMoment 仅创建 MomentDraft 草稿，add_moment_task 下发在 moment 页手动触发。
 */
export const contentTaskRouter = router({
  getMany: permissionProcedure('content', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      const search =
        input?.search ?? (typeof where.search === 'string' ? where.search : where.search?.contains);
      delete where.search;
      where.deletedAt = null;
      if (search) {
        where.title = { contains: search, mode: 'insensitive' };
      }

      const [items, total] = await Promise.all([
        ctx.prisma.contentTask.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ createdAt: 'desc' }],
        }),
        ctx.prisma.contentTask.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('content', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.prisma.contentTask.findFirst({ where: { id: input.id, deletedAt: null } });
    }),

  create: permissionProcedure('content', 'create')
    .input(z.object({ data: CreateContentTaskSchema }))
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().create(input.data, ctx.user?.id);
    }),

  update: permissionProcedure('content', 'update')
    .input(z.object({ id: z.string(), data: UpdateContentTaskSchema }))
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().update(input.id, input.data, ctx.user?.id);
    }),

  delete: permissionProcedure('content', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().remove(input.id, ctx.user?.id);
    }),

  deleteMany: permissionProcedure('content', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      const r = await ctx.prisma.contentTask.updateMany({
        where: { id: { in: input.ids }, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      return { count: r.count };
    }),

  /** AI 生成物料文案：任务状态机 DRAFT/READY/FAILED → GENERATING → READY/FAILED（brief 以任务落库值为准） */
  generateCopy: permissionProcedure('content', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().generateCopy(input.id, ctx.user?.id);
    }),

  /** AI 生成小红书卡片组（CAROUSEL 分化，P3）：产出 ContentCarouselOutput，渲染/合成在 admin 前端 */
  generateCarousel: permissionProcedure('content', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().generateCarousel(input.id, ctx.user?.id);
    }),

  /** 单页重写（预览溢出修复循环）：只重写指定页 fields，原位替换 */
  regenerateCarouselPage: permissionProcedure('content', 'update')
    .input(
      z.object({
        id: z.string(),
        pageIndex: z.number().int().nonnegative(),
        instruction: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().regenerateCarouselPage(
        input.id,
        input.pageIndex,
        input.instruction,
        ctx.user?.id,
      );
    }),

  /** 合成图片回填（admin 截图上传后）：READY 态覆盖写 generatedAssetIds */
  attachGeneratedAssets: permissionProcedure('content', 'update')
    .input(z.object({ id: z.string(), assetIds: z.array(z.string()).min(1).max(9) }))
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().attachGeneratedAssets(input.id, input.assetIds, ctx.user?.id);
    }),

  /** 公域物料派发（P3）：READY → EXPORTED + assigneeId + 企微应用消息通知（销售手动发布，P1 红线内） */
  dispatch: permissionProcedure('content', 'publish')
    .input(z.object({ id: z.string(), assigneeId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().dispatch(input.id, input.assigneeId, ctx.user?.id);
    }),

  /**
   * 员工端派发（M5-M1）：READY 态写范围标记 + staffDispatchedAt，不改状态机
   * （与企微侧栏 assigneeId 链路并存互不干扰）。
   */
  dispatchToStaff: permissionProcedure('content', 'publish')
    .input(z.object({ id: z.string(), scope: ContentTaskDispatchStaffScopeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getContentTaskService().dispatchToStaff(input.id, input.scope, ctx.user?.id);
    }),

  /** 派发效果视图（M5-M1）：按任务聚合回执（派发数/已成稿/已发布 + 每人明细） */
  staffDispatch: permissionProcedure('content', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ input }) => {
      return getContentTaskService().getStaffDispatch(input.id);
    }),

  /** 派发范围选择器数据（M5-M1）：经销商/门店（一物一码字典缓存）/员工账号，只读 */
  dispatchTargets: permissionProcedure('content', 'read').query(async ({ ctx }) => {
    const [dealers, stores, staff] = await Promise.all([
      ctx.prisma.dealer.findMany({
        where: { isActive: true },
        select: { externalId: true, name: true, level: true, parentExternalId: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      ctx.prisma.store.findMany({
        where: { externalId: { not: null }, deletedAt: null, status: 'ACTIVE' },
        select: { externalId: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      ctx.prisma.staffAccount.findMany({
        where: { isActive: true },
        select: { id: true, name: true, scope: true, dealerName: true },
        orderBy: { updatedAt: 'desc' },
        take: 500,
      }),
    ]);
    return { dealers, stores, staff };
  }),

  /**
   * 记忆驱动选题（仅私域通道；公域 channel 硬拒在服务层）。
   * 建议即时返回不落库，运营点选回填 brief。
   */
  generateTopics: permissionProcedure('content', 'update')
    .input(z.object({ data: GenerateContentTopicsInputSchema }))
    .mutation(async ({ input }) => {
      return getContentTaskService().generateTopics(input.data.channel);
    }),

  /** 转朋友圈草稿（闸门四项；仅建草稿不下发，content:publish 单独授权） */
  sendToMoment: permissionProcedure('content', 'publish')
    .input(z.object({ id: z.string(), data: SendContentToMomentInputSchema.optional() }))
    .mutation(async ({ ctx, input }) => {
      const data = input.data ?? { variantIndex: 0 };
      return getContentTaskService().sendToMoment(input.id, data, ctx.user?.id);
    }),

  /** 拉取关联朋友圈草稿状态推进任务（DISTRIBUTING → DISTRIBUTED / 自愈回 READY） */
  syncDistribution: permissionProcedure('content', 'read')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getContentTaskService().syncDistribution(input.id);
    }),

  /** 分发回执（P2.5）：成员发表回执 + 互动数据（采纳率分子数据源；红线10 仅运营观察） */
  distribution: permissionProcedure('content', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ input }) => {
      return getContentTaskService().getDistribution(input.id);
    }),
});
