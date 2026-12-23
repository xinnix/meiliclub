import { z } from 'zod';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import { staffAgentRunRouter } from './staff-agent-run.router';

const agentRunGetManySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    triggerId: z.string().optional(),
    action: z.string().optional(),
    status: z.string().optional(),
  })
  .optional();

/**
 * AgentRun 执行审计（vision §10「记录」）：只读，无 CRUD 语义。
 * output 为动作产出摘要（任务数/画像数/日报 metrics+narrative），SUMMARY_REPORT 渲染在审计页。
 */
export const agentRunRouter = router({
  getMany: permissionProcedure('agentrun', 'read')
    .input(agentRunGetManySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 20;
      const skip = (page - 1) * pageSize;

      const where: any = {};
      if (input?.triggerId) where.triggerId = input.triggerId;
      if (input?.action) where.action = input.action;
      if (input?.status) where.status = input.status;

      const [items, total] = await Promise.all([
        ctx.prisma.agentRun.findMany({
          where,
          skip,
          take: pageSize,
          orderBy: [{ startedAt: 'desc' }],
          include: { trigger: { select: { id: true, name: true, action: true } } },
        }),
        ctx.prisma.agentRun.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('agentrun', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const run = await ctx.prisma.agentRun.findUnique({
        where: { id: input.id },
        include: { trigger: { select: { id: true, name: true, action: true } } },
      });
      if (!run) throw new NotFoundBusinessException('AgentRun', input.id);
      return run;
    }),

  /** 员工端「小芬」AI 执行审计（Phase 3 盲区 3，复用 agentrun:read） */
  staff: staffAgentRunRouter,
});
