import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { CreateAgentProfileSchema, UpdateAgentProfileSchema } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';

const agentProfileGetManySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

export const agentProfileRouter = createCrudRouterWithCustom(
  'AgentProfile',
  {
    create: CreateAgentProfileSchema,
    update: UpdateAgentProfileSchema,
  },
  () => ({
    getMany: permissionProcedure('agentprofile', 'read')
      .input(agentProfileGetManySchema)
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
          ctx.prisma.agentProfile.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || [{ createdAt: 'asc' }],
            include: { llmConfig: { select: { name: true } } },
          }),
          ctx.prisma.agentProfile.count({ where }),
        ]);

        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('agentprofile', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const profile = await ctx.prisma.agentProfile.findUnique({
          where: { id: input.id },
          include: { llmConfig: { select: { name: true } } },
        });
        if (!profile) throw new NotFoundBusinessException('AgentProfile', input.id);
        return profile;
      }),

    create: permissionProcedure('agentprofile', 'create')
      .input(
        z.object({
          data: CreateAgentProfileSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { data } = input;
        return ctx.prisma.agentProfile.create({
          data: {
            ...data,
            createdById: ctx.user?.id,
            updatedById: ctx.user?.id,
          },
          include: input.include,
          select: input.select,
        });
      }),

    update: permissionProcedure('agentprofile', 'update')
      .input(
        z.object({
          id: z.string(),
          data: UpdateAgentProfileSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { id, data } = input;
        const existing = await ctx.prisma.agentProfile.findUnique({ where: { id } });
        if (!existing) throw new NotFoundBusinessException('AgentProfile', id);

        return ctx.prisma.agentProfile.update({
          where: { id },
          data: { ...data, updatedById: ctx.user?.id },
          include: input.include,
          select: input.select,
        });
      }),

    delete: permissionProcedure('agentprofile', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.agentProfile.delete({ where: { id: input.id } });
      }),

    deleteMany: permissionProcedure('agentprofile', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.agentProfile.deleteMany({ where: { id: { in: input.ids } } });
      }),

    /** 全量跟随默认：清空全部场景的接入绑定（llmConfigId=null → 解析链走平台参数「对话默认接入」）。可逆：applyConfigToAll 可恢复绑定 */
    followDefaultAll: permissionProcedure('agentprofile', 'update').mutation(async ({ ctx }) => {
      const res = await ctx.prisma.agentProfile.updateMany({ data: { llmConfigId: null } });
      return { updated: res.count };
    }),

    /** 全量应用指定接入：全部对话场景统一绑定为该接入（覆盖各自现有绑定）；接入须存在且启用 */
    applyConfigToAll: permissionProcedure('agentprofile', 'update')
      .input(z.object({ llmConfigId: z.string().min(1) }))
      .mutation(async ({ ctx, input }) => {
        const cfg = await ctx.prisma.llmConfig
          .findUnique({ where: { id: input.llmConfigId } })
          .catch(() => null);
        if (!cfg) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `LLM 接入不存在: ${input.llmConfigId}`,
          });
        }
        if (!cfg.enabled) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `接入「${cfg.name}」已停用，请先在「系统设置 → LLM 接入」启用或另选接入`,
          });
        }
        const res = await ctx.prisma.agentProfile.updateMany({
          data: { llmConfigId: input.llmConfigId },
        });
        return { updated: res.count };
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
