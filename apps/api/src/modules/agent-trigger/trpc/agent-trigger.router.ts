import { z } from 'zod';
import type { AgentTriggerAction } from '@wesale/shared';
import {
  CreateAgentTriggerSchema,
  GenerateTaskParamsSchema,
  ProfileRefreshParamsSchema,
  SummaryReportParamsSchema,
  UpdateAgentTriggerSchema,
} from '@wesale/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import { computeNextRunAt } from '../services/compute-next-run';
import { AgentTriggerDispatcherService } from '../services/agent-trigger-dispatcher.service';

const agentTriggerGetManySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

/** update 的 params 复核（schema 不含 action，按行内 action 选对应 ParamsSchema） */
const PARAMS_SCHEMAS: Record<AgentTriggerAction, z.ZodTypeAny> = {
  GENERATE_TASK: GenerateTaskParamsSchema,
  PROFILE_REFRESH: ProfileRefreshParamsSchema,
  SUMMARY_REPORT: SummaryReportParamsSchema,
};

/**
 * Agent 定时触发器（三期）CRUD：动作白名单/调度均走 shared 枚举封闭集
 * （PRD P1 结构性保障：无发送类动作值可存在）；action 创建后不可改；
 * nextRunAt 服务端计算（创建/schedule 变更时重算），CAS 水位由 dispatcher 消费。
 */
export const agentTriggerRouter = createCrudRouterWithCustom(
  'AgentTrigger',
  {
    create: CreateAgentTriggerSchema,
    update: UpdateAgentTriggerSchema,
  },
  () => ({
    getMany: permissionProcedure('agenttrigger', 'read')
      .input(agentTriggerGetManySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const skip = (page - 1) * pageSize;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        if (input?.search) {
          where.name = { contains: input.search, mode: 'insensitive' };
        }

        const [items, total] = await Promise.all([
          ctx.prisma.agentTrigger.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || [{ createdAt: 'desc' }],
            include: { createdBy: { select: { id: true, username: true } } },
          }),
          ctx.prisma.agentTrigger.count({ where }),
        ]);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('agenttrigger', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const trigger = await ctx.prisma.agentTrigger.findUnique({ where: { id: input.id } });
        if (!trigger) throw new NotFoundBusinessException('AgentTrigger', input.id);
        return trigger;
      }),

    create: permissionProcedure('agenttrigger', 'create')
      .input(
        z.object({
          data: CreateAgentTriggerSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { data } = input;
        return ctx.prisma.agentTrigger.create({
          data: {
            name: data.name,
            action: data.action,
            schedule: data.schedule,
            enabled: data.enabled,
            params: (data.params ?? undefined) as never,
            nextRunAt: computeNextRunAt(data.schedule, new Date()),
            createdById: ctx.user?.id,
            updatedById: ctx.user?.id,
          },
          include: input.include,
          select: input.select,
        });
      }),

    update: permissionProcedure('agenttrigger', 'update')
      .input(
        z.object({
          id: z.string(),
          data: UpdateAgentTriggerSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { id, data } = input;
        const existing = await ctx.prisma.agentTrigger.findUnique({ where: { id } });
        if (!existing) throw new NotFoundBusinessException('AgentTrigger', id);

        // params 复核：update schema 不含 action，按行内 action 选对应 Schema
        let params: unknown = undefined;
        if (data.params !== undefined) {
          params = PARAMS_SCHEMAS[existing.action as AgentTriggerAction].parse(data.params);
        }
        return ctx.prisma.agentTrigger.update({
          where: { id },
          data: {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
            ...(data.schedule !== undefined
              ? {
                  schedule: data.schedule,
                  // 调度变更重算 CAS 水位（旧水位丢弃，下个整点重新起算）
                  nextRunAt: computeNextRunAt(data.schedule, new Date()),
                }
              : {}),
            ...(params !== undefined ? { params: params as never } : {}),
            updatedById: ctx.user?.id,
          },
        });
      }),

    delete: permissionProcedure('agenttrigger', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.agentTrigger.delete({ where: { id: input.id } });
      }),

    deleteMany: permissionProcedure('agenttrigger', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.agentTrigger.deleteMany({ where: { id: { in: input.ids } } });
      }),

    /** 手动触发一次：建审计行后 fire-and-forget 执行；不推进 nextRunAt（不占调度水位） */
    runOnce: permissionProcedure('agenttrigger', 'update')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        const trigger = await ctx.prisma.agentTrigger.findUnique({ where: { id: input.id } });
        if (!trigger) throw new NotFoundBusinessException('AgentTrigger', input.id);
        if (!trigger.enabled)
          throw new NotFoundBusinessException('AgentTrigger(enabled=false)', input.id);

        const run = await ctx.prisma.agentRun.create({
          data: { triggerId: trigger.id, action: trigger.action, status: 'RUNNING' },
        });
        const dispatcher = ctx.app.get(AgentTriggerDispatcherService);
        void dispatcher.executeForRun(trigger.id, run.id).catch(() => undefined);
        return { runId: run.id };
      }),
  }),
  {
    includeGetMany: false,
    includeGetOne: false,
    includeCreate: false,
    includeUpdate: false,
    includeDelete: false,
    includeDeleteMany: false,
  },
);
