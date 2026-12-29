import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { CreateProductCategorySchema, UpdateProductCategorySchema } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { normalizeCategoryText } from '../services/product-category.util';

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

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

/**
 * 商城商品分类（ProductCategory，单级）：
 * - 新权限域 productCategory:read/create/update/delete；
 * - 改名事务内同步刷新 Product.category 与 ProfitSharingRule.category 冗余文本；
 * - 被商品或分账规则引用的分类拒绝删除，提示改为停用（ARCHIVED）；未引用可软删。
 */
export const productCategoryRouter = createCrudRouterWithCustom(
  'ProductCategory',
  {
    create: CreateProductCategorySchema,
    update: UpdateProductCategorySchema,
  },
  () => ({
    /** 分类选择器/规则表单用：默认只返回启用分类；includeArchived=true 时连停用一起返回 */
    list: permissionProcedure('productCategory', 'read')
      .input(z.object({ includeArchived: z.boolean().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const rows = await ctx.prisma.productCategory.findMany({
          where: {
            deletedAt: null,
            ...(input?.includeArchived ? {} : { status: 'ACTIVE' }),
          },
          orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
          include: {
            _count: { select: { products: { where: { deletedAt: null } } } },
          },
        });
        return rows.map((row) => ({
          id: row.id,
          name: row.name,
          sort: row.sort,
          status: row.status,
          displayOnly: row.displayOnly === true,
          productCount: (row as { _count?: { products?: number } })._count?.products ?? 0,
        }));
      }),

    getMany: permissionProcedure('productCategory', 'read')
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
          ctx.prisma.productCategory.findMany({
            where,
            include: { _count: { select: { products: { where: { deletedAt: null } } } } },
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'asc' }],
          }),
          ctx.prisma.productCategory.count({ where }),
        ]);
        return {
          items: items.map((row) => ({
            ...row,
            productCount: (row as { _count?: { products?: number } })._count?.products ?? 0,
          })),
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      }),

    getOne: permissionProcedure('productCategory', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const row = await ctx.prisma.productCategory.findFirst({
          where: { id: input.id, deletedAt: null },
          include: { _count: { select: { products: { where: { deletedAt: null } } } } },
        });
        if (!row) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '商品分类不存在' });
        }
        return {
          ...row,
          productCount: (row as { _count?: { products?: number } })._count?.products ?? 0,
        };
      }),

    create: permissionProcedure('productCategory', 'create')
      .input(z.object({ data: CreateProductCategorySchema }))
      .mutation(async ({ ctx, input }) => {
        const name = normalizeCategoryText(input.data.name);
        if (!name) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: '分类名称不能为空' });
        }
        const duplicate = await ctx.prisma.productCategory.findFirst({
          where: { name, deletedAt: null },
          select: { id: true },
        });
        if (duplicate) {
          throw new TRPCError({ code: 'CONFLICT', message: `分类「${name}」已存在` });
        }
        try {
          return await ctx.prisma.productCategory.create({
            data: {
              name,
              sort: input.data.sort ?? 0,
              status: input.data.status ?? 'ACTIVE',
              displayOnly: input.data.displayOnly ?? false,
            },
          });
        } catch (err) {
          if (isUniqueConstraintError(err)) {
            throw new TRPCError({ code: 'CONFLICT', message: `分类「${name}」已存在` });
          }
          throw err;
        }
      }),

    update: permissionProcedure('productCategory', 'update')
      .input(z.object({ id: z.string(), data: UpdateProductCategorySchema }))
      .mutation(async ({ ctx, input }) => {
        const current = await ctx.prisma.productCategory.findFirst({
          where: { id: input.id, deletedAt: null },
        });
        if (!current) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '商品分类不存在' });
        }
        const nextName =
          input.data.name !== undefined ? normalizeCategoryText(input.data.name) : current.name;
        if (!nextName) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: '分类名称不能为空' });
        }
        if (nextName !== current.name) {
          const duplicate = await ctx.prisma.productCategory.findFirst({
            where: { name: nextName, deletedAt: null, id: { not: input.id } },
            select: { id: true },
          });
          if (duplicate) {
            throw new TRPCError({ code: 'CONFLICT', message: `分类「${nextName}」已存在` });
          }
        }

        const data = {
          name: nextName,
          ...(input.data.sort !== undefined ? { sort: input.data.sort } : {}),
          ...(input.data.status !== undefined ? { status: input.data.status } : {}),
          ...(input.data.displayOnly !== undefined ? { displayOnly: input.data.displayOnly } : {}),
        };

        const run = async (tx: any) => {
          const updated = await tx.productCategory.update({
            where: { id: input.id },
            data,
          });
          if (nextName !== current.name) {
            // 分类改名：同步刷新商品与分账规则的冗余展示文本（分账命中按 categoryId，不依赖文本）
            await tx.product.updateMany({
              where: { categoryId: input.id },
              data: { category: nextName },
            });
            await tx.profitSharingRule.updateMany({
              where: { categoryId: input.id },
              data: { category: nextName },
            });
          }
          return updated;
        };

        try {
          return ctx.prisma.$transaction
            ? await ctx.prisma.$transaction(run)
            : await run(ctx.prisma);
        } catch (err) {
          if (isUniqueConstraintError(err)) {
            throw new TRPCError({ code: 'CONFLICT', message: `分类「${nextName}」已存在` });
          }
          throw err;
        }
      }),

    delete: permissionProcedure('productCategory', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        const current = await ctx.prisma.productCategory.findFirst({
          where: { id: input.id, deletedAt: null },
        });
        if (!current) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '商品分类不存在' });
        }
        const [productCount, ruleCount] = await Promise.all([
          ctx.prisma.product.count({
            where: { categoryId: input.id, deletedAt: null },
          }),
          ctx.prisma.profitSharingRule.count({
            where: { categoryId: input.id },
          }),
        ]);
        if (productCount > 0 || ruleCount > 0) {
          const reasons: string[] = [];
          if (productCount > 0) reasons.push(`${productCount} 个商品`);
          if (ruleCount > 0) reasons.push(`${ruleCount} 条分账规则`);
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `分类「${current.name}」仍被${reasons.join('、')}引用，无法删除；请改为停用（ARCHIVED）`,
          });
        }
        return ctx.prisma.productCategory.update({
          where: { id: input.id },
          data: { deletedAt: new Date() },
        });
      }),

    deleteMany: permissionProcedure('productCategory', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        const rows = await ctx.prisma.productCategory.findMany({
          where: { id: { in: input.ids }, deletedAt: null },
          select: { id: true, name: true },
        });
        for (const row of rows) {
          const [productCount, ruleCount] = await Promise.all([
            ctx.prisma.product.count({ where: { categoryId: row.id, deletedAt: null } }),
            ctx.prisma.profitSharingRule.count({ where: { categoryId: row.id } }),
          ]);
          if (productCount > 0 || ruleCount > 0) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: `分类「${row.name}」仍被引用，无法删除；请改为停用（ARCHIVED）`,
            });
          }
        }
        return ctx.prisma.productCategory.updateMany({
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
