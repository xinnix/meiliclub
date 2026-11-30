import { z } from 'zod';
import {
  AgentStyleProfileSchema,
  StyleBatchSourceTypeSchema,
  StyleExampleDraftSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure, getStyleTrainingService } from '../../../trpc/trpc';
import { parseChatLog, MAX_LINES } from '../services/chat-log-parser';

/** 导入原文入口上限（2MB，与 rawContent 审计快照对齐） */
const CONTENT_MAX = 2_000_000;

const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    status: z.string().optional(),
  })
  .optional();

export const styleTrainingRouter = router({
  /** 向导第 2 步：同步解析预览（不落库） */
  previewParse: permissionProcedure('styleTraining', 'create')
    .input(z.object({ content: z.string().min(1).max(CONTENT_MAX) }))
    .query(async ({ input }) => parseChatLog(input.content, { maxLines: MAX_LINES })),

  createBatch: permissionProcedure('styleTraining', 'create')
    .input(
      z.object({
        sourceType: StyleBatchSourceTypeSchema,
        content: z.string().min(1).max(CONTENT_MAX),
        fileName: z.string().max(255).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return getStyleTrainingService().createBatch({
        sourceType: input.sourceType,
        content: input.content,
        fileName: input.fileName,
        adminId: ctx.user?.id,
      });
    }),

  analyze: permissionProcedure('styleTraining', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => getStyleTrainingService().analyzeBatch(input.id)),

  getOne: permissionProcedure('styleTraining', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const batch = await ctx.prisma.styleTrainingBatch.findUnique({
        where: { id: input.id },
        include: {
          examples: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          appliedBy: { select: { id: true, username: true } },
          createdBy: { select: { id: true, username: true } },
        },
      });
      if (!batch) throw new Error('批次不存在');
      return batch;
    }),

  getMany: permissionProcedure('styleTraining', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;
      const where: Record<string, unknown> = {};
      if (input?.status) where.status = input.status;

      const [items, total] = await Promise.all([
        ctx.prisma.styleTrainingBatch.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: { createdAt: 'desc' },
          // 列表不拖大字段（rawContent/parsedPairs），详情页才取
          omit: { rawContent: true, parsedPairs: true },
        }),
        ctx.prisma.styleTrainingBatch.count({ where }),
      ]);
      return {
        items,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      };
    }),

  updateDraft: permissionProcedure('styleTraining', 'update')
    .input(
      z.object({
        id: z.string(),
        styleProfile: AgentStyleProfileSchema.nullable().optional(),
        examples: z.array(StyleExampleDraftSchema).max(20).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const { id, styleProfile, examples } = input;
      // zod v4 .catch 的 infer optional 既有坑：显式归一为恒有值形状
      await getStyleTrainingService().updateDraft(id, {
        styleProfile,
        examples: examples?.map((e) => ({
          sceneTag: e.sceneTag ?? 'OTHER',
          customerMsg: e.customerMsg ?? '',
          servicerReply: e.servicerReply ?? '',
        })),
      });
      return { ok: true };
    }),

  // 注意：tRPC v11 的 router 把 apply 保留为内部方法名，procedure 键不能用 apply
  applyBatch: permissionProcedure('styleTraining', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await getStyleTrainingService().applyBatch(input.id, ctx.user?.id);
      return { ok: true };
    }),

  retire: permissionProcedure('styleTraining', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      await getStyleTrainingService().retireBatch(input.id);
      return { ok: true };
    }),

  deleteBatch: permissionProcedure('styleTraining', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      await getStyleTrainingService().deleteBatch(input.id);
      return { ok: true };
    }),
});
