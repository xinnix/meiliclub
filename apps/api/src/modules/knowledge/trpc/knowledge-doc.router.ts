import { z } from 'zod';
import { CreateKnowledgeDocSchema, KnowledgeDocStatusSchema } from '@meiliclub/shared';
import { router, permissionProcedure, getKnowledgeDocService } from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';

const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    status: KnowledgeDocStatusSchema.optional(),
  })
  .optional();

/**
 * 知识文档导入（F5.1）：上传后的文档产线实体管理。
 * create 由 admin 上传元信息触发（文件本体走 POST /upload/knowledge-doc）；
 * hash 重复时返回 duplicate，前端弹窗确认后 force=true 重建。
 */
export const knowledgeDocRouter = router({
  getMany: permissionProcedure('knowledge', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;
      const where: any = { deletedAt: null };
      if (input?.status) where.status = input.status;

      const [items, total] = await Promise.all([
        ctx.prisma.knowledgeDoc.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: { createdAt: 'desc' },
        }),
        ctx.prisma.knowledgeDoc.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('knowledge', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const doc = await ctx.prisma.knowledgeDoc.findUnique({ where: { id: input.id } });
      if (!doc || doc.deletedAt)
        throw new NotFoundBusinessException('KnowledgeDoc', input.id, ErrorCodes.NOT_FOUND);
      return doc;
    }),

  create: permissionProcedure('knowledge', 'create')
    .input(z.object({ data: CreateKnowledgeDocSchema }))
    .mutation(async ({ ctx, input }) => {
      return getKnowledgeDocService().createDoc(input.data, ctx.user?.id ?? null);
    }),

  retry: permissionProcedure('knowledge', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      await getKnowledgeDocService().retryDoc(input.id);
      return { success: true };
    }),

  /** 删除文档并级联软删其提炼的全部条目（前端弹窗显示 removedNodes 条数提示） */
  delete: permissionProcedure('knowledge', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getKnowledgeDocService().deleteDoc(input.id);
    }),
});
