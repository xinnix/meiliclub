import { z } from 'zod';
import { CreateStoreSchema, UpdateStoreSchema } from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';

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
 * 门店管理：软删 CRUD（保留历史订单归属引用），对齐 gift 先例的手写软删路由。
 * 收银台（pos.router）消费 getMany + where { status: 'ACTIVE' } 做门店下拉，不另设端点。
 */
export const storeRouter = router({
  getMany: permissionProcedure('store', 'read')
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
        ctx.prisma.store.findMany({
          where,
          include: { liveCode: { select: { id: true, name: true, status: true } } },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'desc' }],
        }),
        ctx.prisma.store.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('store', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const store = await ctx.prisma.store.findUnique({ where: { id: input.id } });
      if (!store || store.deletedAt)
        throw new NotFoundBusinessException('Store', input.id, ErrorCodes.NOT_FOUND);
      return store;
    }),

  create: permissionProcedure('store', 'create')
    .input(z.object({ data: CreateStoreSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.store.create({
        data: { ...input.data, createdById: ctx.user?.id },
      });
    }),

  update: permissionProcedure('store', 'update')
    .input(z.object({ id: z.string(), data: UpdateStoreSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.store.update({ where: { id: input.id }, data: input.data });
    }),

  /** 软删（门店不物理删除，历史订单的 storeId 归属保留） */
  delete: permissionProcedure('store', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.store.update({
        where: { id: input.id },
        data: { deletedAt: new Date(), status: 'INACTIVE' },
      });
    }),

  deleteMany: permissionProcedure('store', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.store.updateMany({
        where: { id: { in: input.ids } },
        data: { deletedAt: new Date(), status: 'INACTIVE' },
      });
    }),
});
