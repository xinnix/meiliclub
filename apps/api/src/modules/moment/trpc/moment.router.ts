import { z } from 'zod';
import {
  CreateMomentDraftSchema,
  GenerateMomentCopyInputSchema,
  UpdateMomentDraftSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import {
  getMomentDraftService,
  getMomentLlmService,
  getMomentPublishService,
} from '../../../trpc/trpc';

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
 * 朋友圈草稿管理（backlog Phase 3 #4：内容辅助，不自动发）
 * 手写 router：下发/生成/同步为自定义 action，软删手动过滤（soft-delete 扩展不覆盖）
 */
export const momentRouter = router({
  getMany: permissionProcedure('moment', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      const search =
        input?.search ?? (typeof where.search === 'string' ? where.search : where.search?.contains);
      delete where.search;
      // 软删过滤（对齐 coupon.router 先例）
      where.deletedAt = null;
      if (search) {
        where.title = { contains: search, mode: 'insensitive' };
      }

      const [items, total] = await Promise.all([
        ctx.prisma.momentDraft.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ createdAt: 'desc' }],
        }),
        ctx.prisma.momentDraft.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('moment', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.prisma.momentDraft.findFirst({ where: { id: input.id, deletedAt: null } });
    }),

  create: permissionProcedure('moment', 'create')
    .input(z.object({ data: CreateMomentDraftSchema }))
    .mutation(async ({ ctx, input }) => {
      return getMomentDraftService().createDraft(input.data, ctx.user?.id);
    }),

  update: permissionProcedure('moment', 'update')
    .input(z.object({ id: z.string(), data: UpdateMomentDraftSchema }))
    .mutation(async ({ ctx, input }) => {
      return getMomentDraftService().updateDraft(input.id, input.data, ctx.user?.id);
    }),

  delete: permissionProcedure('moment', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return getMomentDraftService().deleteDraft(input.id, ctx.user?.id);
    }),

  /** AI 生成 3 版文案（草稿未保存也可生成；仅内容建议，挑选回填由运营完成） */
  generateCopy: permissionProcedure('moment', 'create')
    .input(z.object({ data: GenerateMomentCopyInputSchema }))
    .mutation(async ({ input }) => {
      return getMomentLlmService().generateCopy(input.data);
    }),

  /** 下发企微发表任务（DRAFT/FAILED 可发；发表由成员在企微客户端手动确认，红线） */
  publish: permissionProcedure('moment', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return getMomentPublishService().publish(input.id, ctx.user?.id);
    }),

  /** 手动同步任务结果（SUBMITTED 状态可用） */
  syncStatus: permissionProcedure('moment', 'read')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getMomentPublishService().syncStatus(input.id);
    }),
});
