import { z } from 'zod';
import { CustomerSegmentSpecSchema } from '@wesale/shared';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import { SegmentQueryService } from '../services/segment-query.service';
import { SegmentCompileService } from '../services/segment-compile.service';

/**
 * 自然语言客户分群（PRD F11）：
 * - compile：NL → DSL 编译（LLM 只产配置不落库，pipeline_assistant 范式）
 * - preview：DSL → 人数 + 采样（执行器实时查询）
 * - CRUD：filterSpec 走 shared CustomerSegmentSpecSchema 契约校验（写入口拦截脏数据）；
 *   软删（deletedAt），lastMemberCount 仅展示缓存（refreshCount 显式重算）
 */
export const segmentRouter = router({
  /** 自然语言编译为筛选 DSL（不落库；保存走 create/update） */
  compile: permissionProcedure('segment', 'create')
    .input(z.object({ naturalQuery: z.string().trim().min(2).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const compiler = ctx.app.get(SegmentCompileService);
      return compiler.compile(input.naturalQuery);
    }),

  /** DSL → 人数 + 成员采样（编译结果预览/列表页成员抽屉共用） */
  preview: permissionProcedure('segment', 'read')
    .input(
      z.object({
        filterSpec: CustomerSegmentSpecSchema,
        page: z.number().int().min(1).optional().default(1),
        limit: z.number().int().min(1).max(100).optional().default(10),
      }),
    )
    .query(async ({ ctx, input }) => {
      const query = ctx.app.get(SegmentQueryService);
      const spec = query.parseSpec(input.filterSpec);
      const { items, total } = await query.listMembers(spec, input.page, input.limit);
      return { items, total };
    }),

  /** 按归属销售分组统计（群发可达口径；Phase 2 预检数据面） */
  countByOwner: permissionProcedure('segment', 'read')
    .input(z.object({ filterSpec: CustomerSegmentSpecSchema }))
    .query(async ({ ctx, input }) => {
      const query = ctx.app.get(SegmentQueryService);
      const spec = query.parseSpec(input.filterSpec);
      return query.countByOwner(spec);
    }),

  getMany: permissionProcedure('segment', 'read')
    .input(
      z
        .object({
          page: z.number().int().min(1).optional(),
          limit: z.number().int().min(1).max(100).optional(),
          pageSize: z.number().int().min(1).max(100).optional(),
          search: z.string().optional(),
          where: z.any().optional(),
          orderBy: z.any().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const limit = input?.limit ?? input?.pageSize ?? 20;
      const rawWhere =
        input?.where && typeof input.where === 'object'
          ? (input.where as Record<string, unknown>)
          : {};
      // 软删过滤恒注入；deletedAt 由服务端独占（调用方传值忽略）
      const where = {
        ...rawWhere,
        deletedAt: null,
        ...(input?.search ? { name: { contains: input.search } } : {}),
      };
      const orderBy =
        input?.orderBy && typeof input.orderBy === 'object' ? input.orderBy : { updatedAt: 'desc' };
      const [items, total] = await Promise.all([
        ctx.prisma.customerSegment.findMany({
          where,
          orderBy,
          skip: (page - 1) * limit,
          take: limit,
        }),
        ctx.prisma.customerSegment.count({ where }),
      ]);
      return { items, total, page, pageSize: limit, totalPages: Math.ceil(total / limit) };
    }),

  getOne: permissionProcedure('segment', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const segment = await ctx.prisma.customerSegment.findFirst({
        where: { id: input.id, deletedAt: null },
      });
      if (!segment) throw new NotFoundBusinessException('CustomerSegment', input.id);
      return segment;
    }),

  create: permissionProcedure('segment', 'create')
    .input(
      z.object({
        name: z.string().trim().min(1).max(30),
        naturalQuery: z.string().trim().min(2).max(500),
        filterSpec: CustomerSegmentSpecSchema,
        remark: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // 写入口先过执行器校验（条件类型/维度合法性在 superRefine 之外再加一层数据面防御）
      ctx.app.get(SegmentQueryService).parseSpec(input.filterSpec);
      return ctx.prisma.customerSegment.create({
        data: {
          name: input.name,
          naturalQuery: input.naturalQuery,
          filterSpec: input.filterSpec,
          remark: input.remark,
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        },
      });
    }),

  update: permissionProcedure('segment', 'update')
    .input(
      z.object({
        id: z.string(),
        name: z.string().trim().min(1).max(30).optional(),
        naturalQuery: z.string().trim().min(2).max(500).optional(),
        filterSpec: CustomerSegmentSpecSchema.optional(),
        remark: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      const existing = await ctx.prisma.customerSegment.findFirst({
        where: { id, deletedAt: null },
      });
      if (!existing) throw new NotFoundBusinessException('CustomerSegment', input.id);
      if (data.filterSpec) {
        ctx.app.get(SegmentQueryService).parseSpec(data.filterSpec);
      }
      return ctx.prisma.customerSegment.update({
        where: { id },
        data: { ...data, updatedById: ctx.user?.id },
      });
    }),

  /** 软删（成员实时执行无快照依赖，软删只为审计回溯） */
  delete: permissionProcedure('segment', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.prisma.customerSegment.findFirst({
        where: { id: input.id, deletedAt: null },
      });
      if (!existing) throw new NotFoundBusinessException('CustomerSegment', input.id);
      await ctx.prisma.customerSegment.update({
        where: { id: input.id },
        data: { deletedAt: new Date() },
      });
      return { ok: true };
    }),

  /** 重算展示缓存人数（列表页「刷新」按钮；成员消费仍实时执行） */
  refreshCount: permissionProcedure('segment', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const segment = await ctx.prisma.customerSegment.findFirst({
        where: { id: input.id, deletedAt: null },
      });
      if (!segment) throw new NotFoundBusinessException('CustomerSegment', input.id);
      const query = ctx.app.get(SegmentQueryService);
      const count = await query.countMembers(query.parseSpec(segment.filterSpec));
      await ctx.prisma.customerSegment.update({
        where: { id: input.id },
        data: { lastMemberCount: count, lastComputedAt: new Date() },
      });
      return { count };
    }),
});
