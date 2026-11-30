import { z } from 'zod';
import {
  CreateKnowledgeNodeSchema,
  ImportIndustryPackSchema,
  UpdateKnowledgeNodeSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure, getKnowledgeService } from '../../../trpc/trpc';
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

export const knowledgeRouter = router({
  getMany: permissionProcedure('knowledge', 'read')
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
          { title: { contains: search, mode: 'insensitive' } },
          { content: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [items, total] = await Promise.all([
        ctx.prisma.knowledgeNode.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ sort: 'asc' }, { updatedAt: 'desc' }],
        }),
        ctx.prisma.knowledgeNode.count({ where }),
      ]);
      return {
        // 剥离 embedding 大字段（1024 维 float JSON，列表不需要，白耗带宽）
        items: items.map(({ embedding: _embedding, ...rest }) => rest),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      };
    }),

  getOne: permissionProcedure('knowledge', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const node = await ctx.prisma.knowledgeNode.findUnique({ where: { id: input.id } });
      if (!node || node.deletedAt)
        throw new NotFoundBusinessException('KnowledgeNode', input.id, ErrorCodes.NOT_FOUND);
      return node;
    }),

  create: permissionProcedure('knowledge', 'create')
    .input(z.object({ data: CreateKnowledgeNodeSchema }))
    .mutation(async ({ ctx, input }) => {
      const node = await ctx.prisma.knowledgeNode.create({
        data: {
          ...input.data,
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        },
      });
      getKnowledgeService().invalidate();
      // 向量生成失败不阻塞创建（关键词检索仍可用）
      getKnowledgeService()
        .embedNode(node.id)
        .catch(() => undefined);
      return node;
    }),

  update: permissionProcedure('knowledge', 'update')
    .input(z.object({ id: z.string(), data: UpdateKnowledgeNodeSchema }))
    .mutation(async ({ ctx, input }) => {
      const node = await ctx.prisma.knowledgeNode.update({
        where: { id: input.id },
        data: { ...input.data, updatedById: ctx.user?.id },
      });
      getKnowledgeService().invalidate();
      getKnowledgeService()
        .embedNode(node.id)
        .catch(() => undefined);
      return node;
    }),

  delete: permissionProcedure('knowledge', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const node = await ctx.prisma.knowledgeNode.update({
        where: { id: input.id },
        data: { deletedAt: new Date() },
      });
      getKnowledgeService().invalidate();
      return node;
    }),

  deleteMany: permissionProcedure('knowledge', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.prisma.knowledgeNode.updateMany({
        where: { id: { in: input.ids } },
        data: { deletedAt: new Date() },
      });
      getKnowledgeService().invalidate();
      return result;
    }),

  /** 全量重建向量索引（provider/model 变更后） */
  rebuildIndex: permissionProcedure('knowledge', 'update').mutation(async () => {
    return getKnowledgeService().rebuildIndex();
  }),

  /** 领域包三件套 Markdown 导入（PRD D11）：product_kb/objection_rules → 知识节点；persona_prompt → KF 接待人设 */
  importIndustryPack: permissionProcedure('knowledge', 'create')
    .input(ImportIndustryPackSchema)
    .mutation(async ({ ctx, input }) => {
      return getKnowledgeService().importIndustryPack(input, ctx.user?.id);
    }),
});
