import { z } from 'zod';
import { CreateLlmConfigSchema, UpdateLlmConfigSchema } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';

const llmConfigGetManySchema = z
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
 * LLM 接入配置（apiUrl/apiKey/model 三件套一条记录），
 * 供 AI 场景（AgentProfile.llmConfigId）选择引用。
 * 列表接口隐藏 apiKey；详情（编辑回显）返回，由前端 Password 输入遮显。
 */
export const llmConfigRouter = createCrudRouterWithCustom(
  'LlmConfig',
  {
    create: CreateLlmConfigSchema,
    update: UpdateLlmConfigSchema,
  },
  () => ({
    getMany: permissionProcedure('llmconfig', 'read')
      .input(llmConfigGetManySchema)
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
            { model: { contains: searchTerm, mode: 'insensitive' } },
          ];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.llmConfig.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || [{ createdAt: 'asc' }],
            select: llmConfigListSelect,
          }),
          ctx.prisma.llmConfig.count({ where }),
        ]);

        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('llmconfig', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const config = await ctx.prisma.llmConfig.findUnique({
          where: { id: input.id },
        });
        if (!config) throw new NotFoundBusinessException('LlmConfig', input.id);
        return config;
      }),

    create: permissionProcedure('llmconfig', 'create')
      .input(z.object({ data: CreateLlmConfigSchema }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.llmConfig.create({
          data: {
            ...input.data,
            createdById: ctx.user?.id,
            updatedById: ctx.user?.id,
          },
        });
      }),

    update: permissionProcedure('llmconfig', 'update')
      .input(z.object({ id: z.string(), data: UpdateLlmConfigSchema }))
      .mutation(async ({ ctx, input }) => {
        const { id, data } = input;
        const existing = await ctx.prisma.llmConfig.findUnique({ where: { id } });
        if (!existing) throw new NotFoundBusinessException('LlmConfig', id);

        return ctx.prisma.llmConfig.update({
          where: { id },
          data: { ...data, updatedById: ctx.user?.id },
        });
      }),

    delete: permissionProcedure('llmconfig', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.llmConfig.delete({ where: { id: input.id } });
      }),

    deleteMany: permissionProcedure('llmconfig', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.llmConfig.deleteMany({ where: { id: { in: input.ids } } });
      }),

    /**
     * 拉取该接入可用的模型列表（OpenAI 兼容 GET /models，Bearer 该记录的 apiKey）。
     * 供 Agent 配置表单的「模型覆盖」下拉使用。
     */
    listModels: permissionProcedure('llmconfig', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const cfg = await ctx.prisma.llmConfig.findUnique({ where: { id: input.id } });
        if (!cfg) throw new NotFoundBusinessException('LlmConfig', input.id);

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10_000);
        try {
          const res = await fetch(`${cfg.apiUrl.replace(/\/+$/, '')}/models`, {
            headers: { Authorization: `Bearer ${cfg.apiKey}` },
            signal: controller.signal,
          });
          if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(`上游 /models 返回 ${res.status} ${text.slice(0, 120)}`);
          }
          const data = await res.json();
          const models = (Array.isArray(data?.data) ? data.data : [])
            .filter((m: any) => typeof m?.id === 'string')
            .map((m: any) => ({
              id: m.id as string,
              name: typeof m?.name === 'string' ? m.name : m.id,
            }));
          return { models };
        } catch (err: any) {
          throw new Error(`拉取模型列表失败: ${err?.message ?? err}`);
        } finally {
          clearTimeout(timeout);
        }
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

/** 列表输出字段：隐藏 apiKey 明文（编辑经 getOne 回显，前端遮显） */
const llmConfigListSelect = {
  id: true,
  name: true,
  apiUrl: true,
  model: true,
  enabled: true,
  inputPricePer1M: true,
  outputPricePer1M: true,
  remark: true,
  createdAt: true,
  updatedAt: true,
} as const;
