import { z } from 'zod';
import {
  ContentAssetStatusSchema,
  ContentAssetTypeSchema,
  CreateContentAssetSchema,
  UpdateContentAssetSchema,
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
 * 内容素材库（F10 P1）
 * 纯 CRUD，无外部依赖，直接用 ctx.prisma（对齐 material 模块的路由-only 形状）。
 */
export const contentAssetRouter = router({
  getMany: permissionProcedure('content', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      where.deletedAt = null;
      // 轮播图合成产物（GENERATED）是任务产物不是库素材，素材库列表不展示（getOne 仍可按 id 取）
      where.source = { not: 'GENERATED' };
      // dataProvider 把搜索值放在 where.search.contains（顶层 search 为空），两处都取
      const search = input?.search ?? where.search?.contains;
      delete where.search;
      if (search) {
        where.OR = [
          { caption: { contains: search, mode: 'insensitive' } },
          { assetUrl: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [items, total] = await Promise.all([
        ctx.prisma.contentAsset.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ createdAt: 'desc' }],
        }),
        ctx.prisma.contentAsset.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('content', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const asset = await ctx.prisma.contentAsset.findUnique({ where: { id: input.id } });
      if (!asset || asset.deletedAt)
        throw new NotFoundBusinessException('ContentAsset', input.id, ErrorCodes.NOT_FOUND);
      return asset;
    }),

  create: permissionProcedure('content', 'create')
    .input(z.object({ data: CreateContentAssetSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.contentAsset.create({
        data: {
          ...input.data,
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        },
      });
    }),

  update: permissionProcedure('content', 'update')
    .input(z.object({ id: z.string(), data: UpdateContentAssetSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.contentAsset.update({
        where: { id: input.id },
        data: { ...input.data, updatedById: ctx.user?.id },
      });
    }),

  delete: permissionProcedure('content', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.contentAsset.update({
        where: { id: input.id },
        data: { deletedAt: new Date() },
      });
    }),

  deleteMany: permissionProcedure('content', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.contentAsset.updateMany({
        where: { id: { in: input.ids } },
        data: { deletedAt: new Date() },
      });
    }),

  /**
   * 素材选择器数据源：启用中的素材（知识条目关联、后续内容任务选用）
   */
  options: permissionProcedure('content', 'read')
    .input(z.object({ type: ContentAssetTypeSchema.optional() }).optional())
    .query(async ({ ctx, input }) => {
      return ctx.prisma.contentAsset.findMany({
        where: {
          deletedAt: null,
          status: ContentAssetStatusSchema.enum.ACTIVE,
          // 与 getMany 同口径：GENERATED 合成产物不进素材选择器
          source: { not: 'GENERATED' },
          ...(input?.type ? { type: input.type } : {}),
        },
        select: { id: true, type: true, assetUrl: true, caption: true, mimeType: true },
        orderBy: [{ createdAt: 'desc' }],
        take: 200,
      });
    }),
});
