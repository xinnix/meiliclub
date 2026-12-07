import { z } from 'zod';
import { Prisma } from '@meiliclub/database';
import {
  CreateCouponTemplateSchema,
  UpdateCouponTemplateSchema,
  CouponStatusSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';

/** Json? 列不接受字面量 null，需显式 JsonNull（门店范围为 LIST 时的 storeId 数组） */
function normalizeScopeIds<T extends { storeScopeIds?: string[] | null }>(
  data: T,
): Omit<T, 'storeScopeIds'> & { storeScopeIds?: string[] | typeof Prisma.JsonNull } {
  const { storeScopeIds, ...rest } = data;
  if (storeScopeIds === undefined) return rest as Omit<T, 'storeScopeIds'>;
  return {
    ...rest,
    storeScopeIds: storeScopeIds === null ? Prisma.JsonNull : storeScopeIds,
  } as Omit<T, 'storeScopeIds'> & { storeScopeIds?: string[] | typeof Prisma.JsonNull };
}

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

export const couponRouter = router({
  /** 券模板管理 */
  template: router({
    getMany: permissionProcedure('coupon', 'read')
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
          ctx.prisma.couponTemplate.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || [{ sort: 'asc' }, { updatedAt: 'desc' }],
            include: {
              product: { select: { id: true, name: true, priceFen: true, coverImage: true } },
              serviceItem: { select: { id: true, name: true } },
              _count: { select: { coupons: true } },
            },
          }),
          ctx.prisma.couponTemplate.count({ where }),
        ]);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('coupon', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const template = await ctx.prisma.couponTemplate.findUnique({
          where: { id: input.id },
          include: {
            product: { select: { id: true, name: true, priceFen: true } },
            serviceItem: { select: { id: true, name: true } },
          },
        });
        if (!template || template.deletedAt)
          throw new NotFoundBusinessException('CouponTemplate', input.id, ErrorCodes.NOT_FOUND);
        return template;
      }),

    create: permissionProcedure('coupon', 'create')
      .input(z.object({ data: CreateCouponTemplateSchema }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.couponTemplate.create({
          data: {
            ...normalizeScopeIds(input.data),
            createdById: ctx.user?.id,
            updatedById: ctx.user?.id,
          } as Prisma.CouponTemplateUncheckedCreateInput,
        });
      }),

    update: permissionProcedure('coupon', 'update')
      .input(z.object({ id: z.string(), data: UpdateCouponTemplateSchema }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.couponTemplate.update({
          where: { id: input.id },
          data: {
            ...normalizeScopeIds(input.data),
            updatedById: ctx.user?.id,
          } as Prisma.CouponTemplateUncheckedUpdateInput,
        });
      }),

    delete: permissionProcedure('coupon', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.couponTemplate.update({
          where: { id: input.id },
          data: { deletedAt: new Date() },
        });
      }),

    deleteMany: permissionProcedure('coupon', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.couponTemplate.updateMany({
          where: { id: { in: input.ids } },
          data: { deletedAt: new Date() },
        });
      }),
  }),

  /** 发放记录（只读审计） */
  issued: router({
    getMany: permissionProcedure('coupon', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        if (where.status) {
          const parsed = CouponStatusSchema.safeParse(where.status);
          if (parsed.success) where.status = parsed.data;
        }
        const [items, total] = await Promise.all([
          ctx.prisma.coupon.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: { createdAt: 'desc' },
            include: {
              template: { select: { id: true, name: true } },
              contact: {
                select: { id: true, nickname: true, avatarUrl: true, externalUserId: true },
              },
              claimedUser: { select: { id: true, username: true } },
              order: { select: { id: true, orderNo: true, status: true } },
            },
          }),
          ctx.prisma.coupon.count({ where }),
        ]);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),
  }),
});
