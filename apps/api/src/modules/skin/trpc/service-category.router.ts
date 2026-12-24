import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { CreateServiceCategorySchema, UpdateServiceCategorySchema } from '@meiliclub/shared';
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
 * 服务项目分类（两级：parentId=null 一级，parentId 非空 二级）。
 * 权限复用 skinServiceItem:*（分类是护肤服务目录的从属配置，不新增权限域）。
 * 软删：deletedAt；删除一级分类要求先清空其下二级分类。
 */
export const serviceCategoryRouter = createCrudRouterWithCustom(
  'ServiceCategory',
  {
    create: CreateServiceCategorySchema,
    update: UpdateServiceCategorySchema,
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
          where.name = { contains: search, mode: 'insensitive' };
        }

        const [items, total] = await Promise.all([
          ctx.prisma.serviceCategory.findMany({
            where,
            include: {
              parent: { select: { id: true, name: true } },
              _count: { select: { serviceItems: { where: { deletedAt: null } } } },
            },
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'asc' }],
          }),
          ctx.prisma.serviceCategory.count({ where }),
        ]);
        return {
          items,
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      }),

    getOne: permissionProcedure('skinServiceItem', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const row = await ctx.prisma.serviceCategory.findFirst({
          where: { id: input.id, deletedAt: null },
          include: { parent: { select: { id: true, name: true } } },
        });
        if (!row) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '分类不存在' });
        }
        return row;
      }),

    create: permissionProcedure('skinServiceItem', 'create')
      .input(z.object({ data: CreateServiceCategorySchema }))
      .mutation(async ({ ctx, input }) => {
        const { parentId, ...rest } = input.data;
        if (parentId) {
          const parent = await ctx.prisma.serviceCategory.findFirst({
            where: { id: parentId, deletedAt: null, status: 'ACTIVE' },
            select: { id: true, parentId: true },
          });
          if (!parent) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: '上级分类不存在或已停用' });
          }
          if (parent.parentId) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: '分类最多两级' });
          }
        }
        return ctx.prisma.serviceCategory.create({
          data: { ...rest, parentId: parentId ?? null },
        });
      }),

    update: permissionProcedure('skinServiceItem', 'update')
      .input(z.object({ id: z.string(), data: UpdateServiceCategorySchema }))
      .mutation(async ({ ctx, input }) => {
        const current = await ctx.prisma.serviceCategory.findFirst({
          where: { id: input.id, deletedAt: null },
          include: { _count: { select: { children: { where: { deletedAt: null } } } } },
        });
        if (!current) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '分类不存在' });
        }
        const { parentId, ...rest } = input.data;
        if (parentId !== undefined && parentId !== current.parentId) {
          if (parentId === input.id) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: '不能将分类设为自身子级' });
          }
          if (parentId) {
            const parent = await ctx.prisma.serviceCategory.findFirst({
              where: { id: parentId, deletedAt: null, status: 'ACTIVE' },
              select: { id: true, parentId: true },
            });
            if (!parent) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: '上级分类不存在或已停用' });
            }
            if (parent.parentId) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: '分类最多两级' });
            }
            if (current._count.children > 0) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: '存在下级分类，不能设为子级' });
            }
          }
        }
        return ctx.prisma.serviceCategory.update({
          where: { id: input.id },
          data: {
            ...rest,
            ...(parentId !== undefined ? { parentId: parentId ?? null } : {}),
          },
        });
      }),

    delete: permissionProcedure('skinServiceItem', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        const row = await ctx.prisma.serviceCategory.findFirst({
          where: { id: input.id, deletedAt: null },
          include: { _count: { select: { children: { where: { deletedAt: null } } } } },
        });
        if (!row) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '分类不存在' });
        }
        if (row._count.children > 0) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: '请先删除下级分类' });
        }
        return ctx.prisma.serviceCategory.update({
          where: { id: input.id },
          data: { deletedAt: new Date() },
        });
      }),

    deleteMany: permissionProcedure('skinServiceItem', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        const withChildren = await ctx.prisma.serviceCategory.findFirst({
          where: {
            id: { in: input.ids },
            deletedAt: null,
            children: { some: { deletedAt: null } },
          },
          select: { id: true, name: true },
        });
        if (withChildren) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `分类「${withChildren.name}」存在下级分类，请先删除下级分类`,
          });
        }
        return ctx.prisma.serviceCategory.updateMany({
          where: { id: { in: input.ids }, deletedAt: null },
          data: { deletedAt: new Date() },
        });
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
