import { z } from 'zod';
import {
  ContentStyleTemplateStatusSchema,
  CreateContentStyleTemplateSchema,
  parseContentStyleTextConfig,
  UpdateContentStyleTemplateSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';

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
 * 内容风格模板（F10 增强：小红书 CAROUSEL 图文一体风格，生成前可选）
 * 纯 CRUD + options，直接用 ctx.prisma（contentAssetRouter 同型路由-only 形状）；
 * textConfig 写入前经 parseContentStyleTextConfig 收敛（trim + clamp），读侧恒有值。
 */
export const contentStyleTemplateRouter = router({
  getMany: permissionProcedure('content', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      where.deletedAt = null;
      // dataProvider 把搜索值放在 where.search.contains（顶层 search 为空），两处都取
      const search = input?.search ?? where.search?.contains;
      delete where.search;
      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [items, total] = await Promise.all([
        ctx.prisma.contentStyleTemplate.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ createdAt: 'desc' }],
        }),
        ctx.prisma.contentStyleTemplate.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('content', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const template = await ctx.prisma.contentStyleTemplate.findUnique({
        where: { id: input.id },
      });
      if (!template || template.deletedAt)
        throw new NotFoundBusinessException('ContentStyleTemplate', input.id, ErrorCodes.NOT_FOUND);
      return template;
    }),

  create: permissionProcedure('content', 'create')
    .input(z.object({ data: CreateContentStyleTemplateSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.contentStyleTemplate.create({
        data: {
          ...input.data,
          textConfig: parseContentStyleTextConfig(input.data.textConfig),
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        },
      });
    }),

  update: permissionProcedure('content', 'update')
    .input(z.object({ id: z.string(), data: UpdateContentStyleTemplateSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.contentStyleTemplate.update({
        where: { id: input.id },
        data: {
          ...input.data,
          // slug 由 seed 寻址专用，运营不可改（Update schema 本就不收，这里显式兜底）
          slug: undefined,
          ...(input.data.textConfig !== undefined
            ? { textConfig: parseContentStyleTextConfig(input.data.textConfig) }
            : {}),
          updatedById: ctx.user?.id,
        },
      });
    }),

  // 软删 + 停用（status=ARCHIVED）都不使历史任务快照失效（快照方案，见 ContentTask.styleSnapshot）
  delete: permissionProcedure('content', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.contentStyleTemplate.update({
        where: { id: input.id },
        data: { deletedAt: new Date() },
      });
    }),

  deleteMany: permissionProcedure('content', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.contentStyleTemplate.updateMany({
        where: { id: { in: input.ids } },
        data: { deletedAt: new Date() },
      });
    }),

  /**
   * 模板选择器数据源：启用中的模板（内容任务表单、生成前选择）
   */
  options: permissionProcedure('content', 'read')
    .input(z.void().optional())
    .query(async ({ ctx }) => {
      return ctx.prisma.contentStyleTemplate.findMany({
        where: { deletedAt: null, status: ContentStyleTemplateStatusSchema.enum.ACTIVE },
        select: {
          id: true,
          name: true,
          description: true,
          visualTheme: true,
          previewAssetUrl: true,
          textConfig: true,
        },
        orderBy: [{ createdAt: 'asc' }],
        take: 200,
      });
    }),
});
