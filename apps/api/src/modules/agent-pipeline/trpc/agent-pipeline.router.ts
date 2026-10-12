import { z } from 'zod';
import { CreateAgentPipelineSchema, UpdateAgentPipelineSchema } from '@wesale/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { ConflictException, NotFoundBusinessException } from '../../../core/exceptions';
import { KfPipelineDocSchema } from '@wesale/shared';
import { PipelineAssistantService } from '../services/pipeline-assistant.service';
import type { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import { KF_TOOL_REGISTRY } from '../../wechat-kf/kf-tokens';

const agentPipelineGetManySchema = z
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
 * 接待管线（AgentPipeline）CRUD：steps 走 shared KfPipelineDocSchema 契约校验
 * （结构不变式在 superRefine，非法配置在写入口拦截——interpreter 读取端只需 safeParse 兜底）。
 * update 带 version 乐观锁；sceneKey 不可改（消费方按场景键寻址）。
 */
export const agentPipelineRouter = createCrudRouterWithCustom(
  'AgentPipeline',
  {
    create: CreateAgentPipelineSchema,
    update: UpdateAgentPipelineSchema,
  },
  () => ({
    /** 管线编辑 AI 助手（B6）：自然语言 → steps JSON；LLM 只产配置不执行，应用走既有保存路径 */
    composeSteps: permissionProcedure('agentpipeline', 'update')
      .input(
        z.object({
          request: z.string().min(2).max(1000),
          currentSteps: KfPipelineDocSchema.optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const assistant = ctx.app.get(PipelineAssistantService);
        const kfRegistry = ctx.app.get(KF_TOOL_REGISTRY) as ToolRegistryService;
        return assistant.composeSteps(
          { request: input.request, currentSteps: input.currentSteps },
          kfRegistry,
        );
      }),

    getMany: permissionProcedure('agentpipeline', 'read')
      .input(agentPipelineGetManySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const skip = (page - 1) * pageSize;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};

        const searchTerm = input?.search;
        if (searchTerm) {
          where.OR = [
            { name: { contains: searchTerm, mode: 'insensitive' } },
            { sceneKey: { contains: searchTerm, mode: 'insensitive' } },
          ];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.agentPipeline.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || [{ createdAt: 'asc' }],
          }),
          ctx.prisma.agentPipeline.count({ where }),
        ]);

        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('agentpipeline', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const pipeline = await ctx.prisma.agentPipeline.findUnique({
          where: { id: input.id },
        });
        if (!pipeline) throw new NotFoundBusinessException('AgentPipeline', input.id);
        return pipeline;
      }),

    create: permissionProcedure('agentpipeline', 'create')
      .input(
        z.object({
          data: CreateAgentPipelineSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { data } = input;
        return ctx.prisma.agentPipeline.create({
          data: {
            ...data,
            steps: data.steps as any,
            createdById: ctx.user?.id,
            updatedById: ctx.user?.id,
          },
          include: input.include,
          select: input.select,
        });
      }),

    update: permissionProcedure('agentpipeline', 'update')
      .input(
        z.object({
          id: z.string(),
          data: UpdateAgentPipelineSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { id, data } = input;
        const existing = await ctx.prisma.agentPipeline.findUnique({ where: { id } });
        if (!existing) throw new NotFoundBusinessException('AgentPipeline', id);

        // 乐观锁：version 不匹配 = 并发编辑冲突（失败返回 409，前端刷新后重试）
        const updated = await ctx.prisma.agentPipeline.updateMany({
          where: { id, version: data.version },
          data: {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
            ...(data.steps !== undefined ? { steps: data.steps as any } : {}),
            version: { increment: 1 },
            updatedById: ctx.user?.id,
          },
        });
        if (updated.count === 0) {
          throw new ConflictException(
            `管线已被他人修改（版本冲突），请刷新后重试: id=${id}, clientVersion=${data.version}`,
          );
        }
        return ctx.prisma.agentPipeline.findUnique({ where: { id } });
      }),

    delete: permissionProcedure('agentpipeline', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.agentPipeline.delete({ where: { id: input.id } });
      }),

    deleteMany: permissionProcedure('agentpipeline', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.agentPipeline.deleteMany({ where: { id: { in: input.ids } } });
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
