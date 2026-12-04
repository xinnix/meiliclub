import { z } from 'zod';
import {
  AdjustPointsSchema,
  CreateGiftSchema,
  CreateMembershipLevelSchema,
  UpdateGiftSchema,
  UpdateMembershipLevelSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';
import { getPointsService, getMembershipService } from '../../../trpc/trpc';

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

/** 软删（礼品/等级不物理删除，保留历史引用） */
const softDeleteProcedures = (model: 'gift' | 'membershipLevel', resource: string) => ({
  delete: permissionProcedure(resource as never, 'delete' as never)
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return (ctx.prisma as any)[model].update({
        where: { id: input.id },
        data: { deletedAt: new Date() },
      });
    }),
  deleteMany: permissionProcedure(resource as never, 'delete' as never)
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      return (ctx.prisma as any)[model].updateMany({
        where: { id: { in: input.ids } },
        data: { deletedAt: new Date() },
      });
    }),
});

// ============================================
// Gift 子路由 — 积分礼品管理
// ============================================
const giftRouter = router({
  getMany: permissionProcedure('gift', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      where.deletedAt = null;
      if (input?.search) {
        where.name = { contains: input.search, mode: 'insensitive' };
      }

      const [items, total] = await Promise.all([
        ctx.prisma.gift.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'desc' }],
        }),
        ctx.prisma.gift.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('gift', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const gift = await ctx.prisma.gift.findUnique({ where: { id: input.id } });
      if (!gift || gift.deletedAt)
        throw new NotFoundBusinessException('Gift', input.id, ErrorCodes.NOT_FOUND);
      return gift;
    }),

  create: permissionProcedure('gift', 'create')
    .input(z.object({ data: CreateGiftSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.gift.create({
        data: {
          ...input.data,
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        },
      });
    }),

  update: permissionProcedure('gift', 'update')
    .input(z.object({ id: z.string(), data: UpdateGiftSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.gift.update({
        where: { id: input.id },
        data: { ...input.data, updatedById: ctx.user?.id },
      });
    }),

  ...softDeleteProcedures('gift', 'gift'),
});

// ============================================
// Level 子路由 — 会员等级管理
// ============================================
const levelRouter = router({
  getMany: permissionProcedure('level', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};

      const [items, total] = await Promise.all([
        ctx.prisma.membershipLevel.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || { minGrowthValue: 'asc' },
        }),
        ctx.prisma.membershipLevel.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('level', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const level = await ctx.prisma.membershipLevel.findUnique({ where: { id: input.id } });
      if (!level)
        throw new NotFoundBusinessException('MembershipLevel', input.id, ErrorCodes.NOT_FOUND);
      return level;
    }),

  create: permissionProcedure('level', 'create')
    .input(z.object({ data: CreateMembershipLevelSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.membershipLevel.create({
        data: {
          ...input.data,
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        },
      });
    }),

  update: permissionProcedure('level', 'update')
    .input(z.object({ id: z.string(), data: UpdateMembershipLevelSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.membershipLevel.update({
        where: { id: input.id },
        data: { ...input.data, updatedById: ctx.user?.id },
      });
    }),

  delete: permissionProcedure('level', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.membershipLevel.delete({ where: { id: input.id } });
    }),

  deleteMany: permissionProcedure('level', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.membershipLevel.deleteMany({ where: { id: { in: input.ids } } });
    }),

  /** 手动触发成长值周期结算（定时任务补偿 + 测试入口；幂等，可重复执行） */
  settleDue: permissionProcedure('level', 'update').mutation(async () => {
    return getMembershipService().settleDueUsers();
  }),
});

// ============================================
// Ledger 子路由 — 积分流水（只读）
// ============================================
const ledgerRouter = router({
  getMany: permissionProcedure('points', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};

      const [items, total] = await Promise.all([
        ctx.prisma.pointsLedger.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || { createdAt: 'desc' },
          include: {
            user: { select: { id: true, nickname: true, username: true, avatar: true } },
          },
        }),
        ctx.prisma.pointsLedger.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),
});

// ============================================
// 顶层 — 手动调分 + 客户积分摘要
// ============================================
export const pointsRouter = router({
  gift: giftRouter,
  level: levelRouter,
  ledger: ledgerRouter,

  adjustPoints: permissionProcedure('points', 'adjust')
    .input(z.object({ data: AdjustPointsSchema }))
    .mutation(async ({ input }) => {
      return getPointsService().adjust(input.data);
    }),

  /** 调分弹窗回显：用户积分/等级快照/成长值/累计消费 */
  getUserSummary: permissionProcedure('points', 'read')
    .input(z.object({ userId: z.string() }))
    .query(async ({ ctx, input }) => {
      const user = await ctx.prisma.user.findUnique({
        where: { id: input.userId },
        select: {
          id: true,
          nickname: true,
          username: true,
          pointsBalance: true,
          totalPaidFen: true,
          cycleGrowthValue: true,
          lifetimeGrowthValue: true,
          level: { select: { id: true, name: true, icon: true, benefits: true } },
        },
      });
      if (!user) throw new NotFoundBusinessException('User', input.userId, ErrorCodes.NOT_FOUND);
      const { level, ...rest } = user;
      return { ...rest, level };
    }),
});
