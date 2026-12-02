import { z } from 'zod';
import {
  CreateMarketingStrategySchema,
  UpdateMarketingStrategySchema,
  MarketingRunStatusSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import {
  NotFoundBusinessException,
  ValidationException,
  ErrorCodes,
} from '../../../core/exceptions';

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

/**
 * 营销策略与运行记录（F13）。策略 CRUD 权限 marketingStrategy:*；run 只读审计 marketingRun:read。
 * update 时将 DB 行与 input 合并后按 CreateMarketingStrategySchema 复核
 * （action/subjectType 创建后不可改；跨字段硬约束在 shared superRefine）。
 */
export const marketingRouter = router({
  strategy: router({
    getMany: permissionProcedure('marketingStrategy', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        where.deletedAt = null;
        const search = input?.search ?? where.search?.contains;
        delete where.search;
        if (search) {
          where.name = { contains: search, mode: 'insensitive' };
        }
        const [items, total] = await Promise.all([
          ctx.prisma.marketingStrategy.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || { updatedAt: 'desc' },
            include: {
              couponTemplate: { select: { id: true, name: true, status: true } },
              _count: { select: { runs: true } },
            },
          }),
          ctx.prisma.marketingStrategy.count({ where }),
        ]);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('marketingStrategy', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const strategy = await ctx.prisma.marketingStrategy.findUnique({
          where: { id: input.id },
          include: {
            couponTemplate: { select: { id: true, name: true, status: true } },
            _count: { select: { runs: true } },
          },
        });
        if (!strategy || strategy.deletedAt)
          throw new NotFoundBusinessException('MarketingStrategy', input.id, ErrorCodes.NOT_FOUND);
        return strategy;
      }),

    create: permissionProcedure('marketingStrategy', 'create')
      .input(z.object({ data: CreateMarketingStrategySchema }))
      .mutation(async ({ ctx, input }) => {
        const data = input.data;
        return ctx.prisma.$transaction(async (tx) => {
          // 全局默认欢迎福利互斥：同刻仅一条策略持有标记（旧默认即时让位）
          if (data.action === 'SUGGEST_COUPON' && data.isWelcomeDefault) {
            await tx.marketingStrategy.updateMany({
              where: { isWelcomeDefault: true },
              data: { isWelcomeDefault: false },
            });
          }
          return tx.marketingStrategy.create({
            data: {
              ...data,
              ruleParams: data.ruleParams ?? { mode: 'ALWAYS' },
              createdById: ctx.user?.id,
              updatedById: ctx.user?.id,
            },
          });
        });
      }),

    update: permissionProcedure('marketingStrategy', 'update')
      .input(z.object({ id: z.string(), data: UpdateMarketingStrategySchema }))
      .mutation(async ({ ctx, input }) => {
        const existing = await ctx.prisma.marketingStrategy.findUnique({
          where: { id: input.id },
        });
        if (!existing || existing.deletedAt)
          throw new NotFoundBusinessException('MarketingStrategy', input.id, ErrorCodes.NOT_FOUND);
        // 行内不变字段 + update 合并后按创建 schema 复核（跨字段硬约束；action 不可改）
        const merged: Record<string, unknown> = { ...existing, ...input.data };
        // 存量行可空列（ruleParams/aiPrompt/frequencyCap/description 等）可能为 null，而 create
        // schema 的 optional 不接受 null——仅复核副本剔除 null 键；写库仍走 input.data 原样
        for (const key of Object.keys(merged)) {
          if (merged[key] === null) delete merged[key];
        }
        const checked = CreateMarketingStrategySchema.safeParse(merged);
        if (!checked.success) {
          throw new ValidationException(checked.error.issues[0]?.message ?? '策略配置不合法', {
            issues: checked.error.issues.slice(0, 5),
          });
        }
        return ctx.prisma.$transaction(async (tx) => {
          // 全局默认欢迎福利互斥：设为默认时清掉其他策略的标记（显式传 false 取消自身不翻转他人）
          if (input.data.isWelcomeDefault) {
            await tx.marketingStrategy.updateMany({
              where: { isWelcomeDefault: true, id: { not: input.id } },
              data: { isWelcomeDefault: false },
            });
          }
          return tx.marketingStrategy.update({
            where: { id: input.id },
            data: { ...input.data, updatedById: ctx.user?.id },
          });
        });
      }),

    delete: permissionProcedure('marketingStrategy', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.marketingStrategy.update({
          where: { id: input.id },
          data: { deletedAt: new Date(), status: 'ARCHIVED' },
        });
      }),

    deleteMany: permissionProcedure('marketingStrategy', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.marketingStrategy.updateMany({
          where: { id: { in: input.ids }, deletedAt: null },
          data: { deletedAt: new Date(), status: 'ARCHIVED' },
        });
      }),
  }),

  /** 运行记录（只读审计：决策理由/状态/发放凭证） */
  run: router({
    getMany: permissionProcedure('marketingRun', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        if (where.status) {
          const parsed = MarketingRunStatusSchema.safeParse(where.status);
          if (parsed.success) where.status = parsed.data;
        }
        const [items, total] = await Promise.all([
          ctx.prisma.marketingRun.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: { createdAt: 'desc' },
            include: {
              strategy: { select: { id: true, name: true, action: true } },
            },
          }),
          ctx.prisma.marketingRun.count({ where }),
        ]);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('marketingRun', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const run = await ctx.prisma.marketingRun.findUnique({
          where: { id: input.id },
          include: { strategy: { select: { id: true, name: true, action: true } } },
        });
        if (!run)
          throw new NotFoundBusinessException('MarketingRun', input.id, ErrorCodes.NOT_FOUND);
        return run;
      }),
  }),
});
