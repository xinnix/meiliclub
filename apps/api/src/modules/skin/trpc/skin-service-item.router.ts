import { z } from 'zod';
import { CreateSkinServiceItemSchema, UpdateSkinServiceItemSchema } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';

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
 * 测肤到店服务项目（A-P3）：软测肤报告「到店项目」推荐的运营配置。
 * getMany/delete/deleteMany 手写（软删过滤 + 按 sort 排序 + 软删），
 * getOne/create/update 走工厂内置 + RBAC 权限映射。
 */
export const skinServiceItemRouter = createCrudRouterWithCustom(
  'SkinServiceItem',
  {
    create: CreateSkinServiceItemSchema,
    update: UpdateSkinServiceItemSchema,
  },
  (t) => ({
    getMany: permissionProcedure('skinServiceItem', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        where.deletedAt = null;
        const search =
          input?.search ??
          (typeof where.search === 'string' ? where.search : where.search?.contains);
        delete where.search;
        if (search) {
          where.OR = [
            { name: { contains: search, mode: 'insensitive' } },
            { category: { contains: search, mode: 'insensitive' } },
          ];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.skinServiceItem.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'desc' }],
          }),
          ctx.prisma.skinServiceItem.count({ where }),
        ]);
        return {
          items,
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      }),

    delete: permissionProcedure('skinServiceItem', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.skinServiceItem.update({
          where: { id: input.id },
          data: { deletedAt: new Date() },
        });
      }),

    deleteMany: permissionProcedure('skinServiceItem', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.skinServiceItem.updateMany({
          where: { id: { in: input.ids }, deletedAt: null },
          data: { deletedAt: new Date() },
        });
      }),
  }),
  {
    includeGetMany: false,
    includeDelete: false,
    includeDeleteMany: false,
    permissions: {
      getOne: { resource: 'skinServiceItem', action: 'read' },
      create: { resource: 'skinServiceItem', action: 'create' },
      update: { resource: 'skinServiceItem', action: 'update' },
    },
  },
);
