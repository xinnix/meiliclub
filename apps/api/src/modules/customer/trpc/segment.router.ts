import { z } from 'zod';
import { CustomerSegmentSpecSchema, getSegmentSpecVersion } from '@meiliclub/shared';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import { SegmentQueryService } from '../services/segment-query.service';
import { SegmentCompileService } from '../services/segment-compile.service';
import { sanitizeExportFilename } from '../services/segment-export';

/** builder 下拉选项（全量小表；segment:read 权限下统一出口，避免依赖多个业务域 read 权限） */
async function loadBuilderOptions(ctx: { prisma: any }) {
  const [
    employees,
    stores,
    storeStaff,
    productCategories,
    products,
    couponTemplates,
    memberLevels,
    tagDefs,
    tagRows,
  ] = await Promise.all([
    ctx.prisma.employee.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
      take: 500,
    }),
    ctx.prisma.store.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, status: true },
      orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
      take: 500,
    }),
    ctx.prisma.storeStaff.findMany({
      where: { isActive: true },
      select: { id: true, name: true, storeId: true, store: { select: { name: true } } },
      orderBy: [{ storeId: 'asc' }, { name: 'asc' }],
      take: 1000,
    }),
    ctx.prisma.productCategory.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, status: true },
      orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
      take: 500,
    }),
    ctx.prisma.product.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, categoryId: true, category: true },
      orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
      take: 2000,
    }),
    ctx.prisma.couponTemplate.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, status: true },
      orderBy: [{ sort: 'asc' }, { updatedAt: 'desc' }],
      take: 500,
    }),
    ctx.prisma.membershipLevel.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { minGrowthValue: 'asc' },
      take: 100,
    }),
    ctx.prisma.tagDef.findMany({
      where: { status: 'ACTIVE' },
      select: { name: true },
      orderBy: { createdAt: 'desc' },
      take: 500,
    }),
    ctx.prisma.$queryRaw<{ name: string; sources: string[] | null; customers: number }[]>`
        SELECT
          tg->>'name' AS name,
          array_agg(DISTINCT tg->>'source') AS sources,
          COUNT(DISTINCT c.id)::int AS customers
        FROM contacts c, jsonb_array_elements(c.tags) tg
        WHERE c.status <> 'ARCHIVED' AND tg->>'name' IS NOT NULL AND tg->>'name' <> ''
        GROUP BY 1
        ORDER BY customers DESC, name ASC
      `,
  ]);

  const contactTags = new Map<string, { sources: string[]; customers: number }>();
  for (const row of tagRows) {
    contactTags.set(row.name, { sources: row.sources ?? [], customers: row.customers });
  }
  // 词表内但暂无客户使用的标签也保留（便于提前配置），排在有客户的标签之后
  for (const def of tagDefs) {
    if (!contactTags.has(def.name)) {
      contactTags.set(def.name, { sources: [], customers: 0 });
    }
  }
  const tags = [...contactTags.entries()]
    .map(([name, meta]) => ({ name, ...meta }))
    .sort((a, b) => b.customers - a.customers || a.name.localeCompare(b.name));

  return {
    employees,
    stores,
    storeStaff: storeStaff.map((s: any) => ({
      id: s.id,
      name: s.name,
      storeId: s.storeId,
      storeName: s.store?.name ?? null,
    })),
    productCategories,
    products,
    couponTemplates,
    memberLevels,
    tags,
  };
}

/**
 * 客户分群（PRD F11）：
 * - compile：NL → DSL 编译（LLM 只产配置不落库）
 * - preview：DSL → 人数 + 采样 + 三口径统计（全部命中/群发可达/可发券）+ 数据质量 warnings
 * - CRUD：filterSpec 走 shared CustomerSegmentSpecSchema 契约校验（V1 平面 + V2 条件组树）；
 *   软删（deletedAt），lastMemberCount 仅展示缓存（refreshCount 显式重算）
 * - export / memberUserIds：CSV 导出（≤1万行）与发券 userId 物化（≤1万）
 */
export const segmentRouter = router({
  /** 自然语言编译为筛选 DSL（不落库；保存走 create/update） */
  compile: permissionProcedure('segment', 'create')
    .input(z.object({ naturalQuery: z.string().trim().min(2).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const compiler = ctx.app.get(SegmentCompileService);
      return compiler.compile(input.naturalQuery);
    }),

  /** 传统条件 builder 下拉选项（员工/门店/美容师/商品/分类/券模板/等级/标签） */
  builderOptions: permissionProcedure('segment', 'read').query(async ({ ctx }) =>
    loadBuilderOptions(ctx),
  ),

  /** DSL → 人数 + 成员采样 + 三口径统计 + warnings（编译结果预览/列表页成员抽屉共用） */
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
      return query.preview(spec, input.page, input.limit);
    }),

  /** 按归属销售分组统计（群发可达口径；Phase 2 预检数据面） */
  countByOwner: permissionProcedure('segment', 'read')
    .input(z.object({ filterSpec: CustomerSegmentSpecSchema }))
    .query(async ({ ctx, input }) => {
      const query = ctx.app.get(SegmentQueryService);
      const spec = query.parseSpec(input.filterSpec);
      return query.countByOwner(spec);
    }),

  /** 命中成员中已归并小程序账号的 userId 列表（发券复用 coupon.grantBatch） */
  memberUserIds: permissionProcedure('segment', 'read')
    .input(z.object({ filterSpec: CustomerSegmentSpecSchema }))
    .query(async ({ ctx, input }) => {
      const query = ctx.app.get(SegmentQueryService);
      const spec = query.parseSpec(input.filterSpec);
      return query.memberUserIds(spec);
    }),

  /** 实时导出 CSV（上限 1 万行；超限 truncated=true） */
  export: permissionProcedure('segment', 'read')
    .input(
      z.object({
        filterSpec: CustomerSegmentSpecSchema,
        name: z.string().trim().max(60).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const query = ctx.app.get(SegmentQueryService);
      const spec = query.parseSpec(input.filterSpec);
      const res = await query.exportCsv(spec);
      return { ...res, filename: sanitizeExportFilename(input.name ?? '分群成员') };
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
        ...(input?.search ? { name: { contains: input.search, mode: 'insensitive' } } : {}),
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
        naturalQuery: z.string().trim().min(2).max(500).optional(),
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
          naturalQuery: input.naturalQuery ?? '手动条件分群',
          filterSpec: input.filterSpec,
          compileVersion: getSegmentSpecVersion(input.filterSpec),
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
        data: {
          ...data,
          ...(data.filterSpec ? { compileVersion: getSegmentSpecVersion(data.filterSpec) } : {}),
          updatedById: ctx.user?.id,
        },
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
