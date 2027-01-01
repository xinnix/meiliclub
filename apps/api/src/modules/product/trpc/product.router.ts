import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { CreateProductSchema, UpdateProductSchema } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import {
  permissionProcedure,
  publicProcedure,
  getInventoryService,
  getMasterDataGuardService,
} from '../../../trpc/trpc';
import { NotFoundBusinessException, ConflictException, ErrorCodes } from '../../../core/exceptions';
import {
  findCategoryById,
  normalizeCategoryText,
  resolveOrCreateCategoryByName,
} from '../services/product-category.util';

const productGetManySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

export const productRouter = createCrudRouterWithCustom(
  'Product',
  {
    create: CreateProductSchema,
    update: UpdateProductSchema,
  },
  () => ({
    getMany: permissionProcedure('product', 'read')
      .input(productGetManySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const skip = (page - 1) * pageSize;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        where.deletedAt = null;

        let searchTerm = input?.search;
        const whereSearch = where.search;
        if (!searchTerm && whereSearch) {
          if (typeof whereSearch === 'string') {
            searchTerm = whereSearch;
          } else if (typeof whereSearch?.contains === 'string') {
            searchTerm = whereSearch.contains;
          }
        }
        delete where.search;

        if (searchTerm) {
          where.OR = [
            { name: { contains: searchTerm, mode: 'insensitive' } },
            { slug: { contains: searchTerm, mode: 'insensitive' } },
          ];
        }

        const [rows, total] = await Promise.all([
          ctx.prisma.product.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || { sort: 'asc' },
            include: { categoryRef: { select: { displayOnly: true } } },
          }),
          ctx.prisma.product.count({ where }),
        ]);

        const items = rows.map(({ categoryRef, ...row }) => ({
          ...row,
          displayOnly: categoryRef?.displayOnly ?? false,
        }));

        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('product', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const product = await ctx.prisma.product.findUnique({
          where: { id: input.id, deletedAt: null },
          include: { categoryRef: { select: { displayOnly: true } } },
        });
        if (!product)
          throw new NotFoundBusinessException('Product', input.id, ErrorCodes.PRODUCT_NOT_FOUND);
        const { categoryRef, ...rest } = product;
        return { ...rest, displayOnly: categoryRef?.displayOnly ?? false };
      }),

    create: permissionProcedure('product', 'create')
      .input(
        z.object({
          data: CreateProductSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { data } = input;
        const existing = await ctx.prisma.product.findUnique({ where: { slug: data.slug } });
        if (existing)
          throw new ConflictException(
            'Product slug already exists',
            ErrorCodes.PRODUCT_SLUG_EXISTS,
          );

        const { category: rawCategory, categoryId: rawCategoryId, ...rest } = data as any;
        let categoryId: string | null = null;
        let category: string | null = null;
        if (rawCategoryId !== undefined) {
          if (rawCategoryId) {
            const cat = await findCategoryById(ctx.prisma, rawCategoryId);
            if (!cat) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: '商品分类不存在' });
            }
            categoryId = cat.id;
            category = cat.name;
          }
        } else if (rawCategory !== undefined) {
          // 兼容旧入参：只传文本分类时按名称查找或新建分类并绑定 categoryId
          const name = normalizeCategoryText(rawCategory);
          if (name) {
            const cat = await resolveOrCreateCategoryByName(ctx.prisma, name);
            categoryId = cat.id;
            category = cat.name;
          }
        }

        const createData = {
          ...rest,
          categoryId,
          category,
          features: data.features ?? [],
          images: data.images ?? [],
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        };

        // 入参显式带 stock（含 null=不限）：创建商品与 INIT 流水同事务落库
        if (data.stock === undefined) {
          return ctx.prisma.product.create({
            data: createData,
            include: input.include,
            select: input.select,
          });
        }
        return ctx.prisma.$transaction(async (tx) => {
          const created = await tx.product.create({
            data: createData,
            include: input.include,
            select: input.select,
          });
          await tx.productStockLog.create({
            data: {
              productId: created.id,
              type: 'INIT',
              delta: data.stock ?? 0, // stock=null（不限）时流水 delta 记 0，before/after 均 null
              beforeStock: null,
              afterStock: data.stock ?? null,
              reason: '新建商品',
              operatorId: ctx.user?.id ?? null,
            },
          });
          return created;
        });
      }),

    update: permissionProcedure('product', 'update')
      .input(
        z.object({
          id: z.string(),
          data: UpdateProductSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { id, data } = input;
        const existing = await ctx.prisma.product.findUnique({ where: { id } });
        if (!existing)
          throw new NotFoundBusinessException('Product', id, ErrorCodes.PRODUCT_NOT_FOUND);

        // 主数据托管（item 234）：MONO 下同步商品受管字段（名称/售价/封面/上下架）只读，其余本地字段保留
        const guard = getMasterDataGuardService();
        if (guard.isMono('PRODUCT_DICT') && existing.itemcodeExternalId != null) {
          const payload = data as Record<string, unknown>;
          const managedFields = ['name', 'priceFen', 'coverImage', 'status'] as const;
          const changed = managedFields.filter(
            (field) =>
              payload[field] !== undefined &&
              payload[field] !== (existing as Record<string, unknown>)[field],
          );
          if (changed.length > 0) {
            throw guard.readonlyError('PRODUCT_DICT', { action: 'update', conflictIds: [id] });
          }
        }

        if (data.slug && data.slug !== existing.slug) {
          const slugConflict = await ctx.prisma.product.findUnique({ where: { slug: data.slug } });
          if (slugConflict)
            throw new ConflictException(
              'Product slug already exists',
              ErrorCodes.PRODUCT_SLUG_EXISTS,
            );
        }

        const {
          category: rawCategory,
          categoryId: rawCategoryId,
          stock: nextStock,
          ...rest
        } = data as any;
        const stockChanged = nextStock !== undefined && nextStock !== existing.stock;
        const updateData: any = { ...rest, updatedById: ctx.user?.id };
        if (rawCategoryId !== undefined) {
          if (rawCategoryId === null) {
            updateData.categoryId = null;
            updateData.category = null;
          } else {
            const cat = await findCategoryById(ctx.prisma, rawCategoryId);
            if (!cat) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: '商品分类不存在' });
            }
            updateData.categoryId = cat.id;
            updateData.category = cat.name;
          }
        } else if (rawCategory !== undefined) {
          // 兼容旧入参：只传文本分类时按名称查找或新建分类并绑定 categoryId；空值清空绑定
          const name = normalizeCategoryText(rawCategory);
          if (name) {
            const cat = await resolveOrCreateCategoryByName(ctx.prisma, name);
            updateData.categoryId = cat.id;
            updateData.category = cat.name;
          } else {
            updateData.categoryId = null;
            updateData.category = null;
          }
        }

        // stock 未传或未变化：照旧随其它字段一起更新
        if (!stockChanged) {
          if (nextStock !== undefined) updateData.stock = nextStock;
          return ctx.prisma.product.update({
            where: { id },
            data: updateData,
            include: input.include,
            select: input.select,
          });
        }

        // stock 有变化：不直接写 stock，改为 SET 记账（reason='商品编辑'）并与其它字段更新同事务
        return ctx.prisma.$transaction(async (tx) => {
          if (nextStock === null) {
            // 改为「不限库存」：SET 语义受限（quantity 必须 ≥0），直接落 null 并记 ADJUST_SET 流水（delta=0）
            await tx.product.updateMany({
              where: { id, deletedAt: null },
              data: {
                stock: null,
                ...(ctx.user?.id ? { updatedById: ctx.user.id } : {}),
              },
            });
            await tx.productStockLog.create({
              data: {
                productId: id,
                type: 'ADJUST_SET',
                delta: 0,
                beforeStock: existing.stock,
                afterStock: null,
                reason: '商品编辑',
                operatorId: ctx.user?.id ?? null,
              },
            });
          } else {
            await getInventoryService().adjustInTx(
              tx,
              {
                productId: id,
                mode: 'SET',
                quantity: nextStock,
                reason: '商品编辑',
              },
              ctx.user?.id,
            );
          }
          return tx.product.update({
            where: { id },
            data: updateData,
            include: input.include,
            select: input.select,
          });
        });
      }),

    delete: permissionProcedure('product', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.product.update({
          where: { id: input.id },
          data: { deletedAt: new Date() },
        });
      }),

    deleteMany: permissionProcedure('product', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.product.updateMany({
          where: { id: { in: input.ids } },
          data: { deletedAt: new Date() },
        });
      }),

    getActive: publicProcedure.query(async ({ ctx }) => {
      // publicProcedure：与 REST /products/active 同语义——顾客侧浏览入口，排除营销辅助品
      const rows = await ctx.prisma.product.findMany({
        where: { status: 'ACTIVE', deletedAt: null, marketingOnly: false },
        orderBy: { sort: 'asc' },
        select: {
          id: true,
          name: true,
          slug: true,
          shortDescription: true,
          coverImage: true,
          priceFen: true,
          originalPriceFen: true,
          billingCycle: true,
          features: true,
          category: true,
          categoryId: true,
          trialDays: true,
          categoryRef: { select: { displayOnly: true } },
        },
      });
      return rows.map(({ categoryRef, ...row }) => ({
        ...row,
        displayOnly: categoryRef?.displayOnly ?? false,
      }));
    }),

    getBySlug: publicProcedure
      .input(z.object({ slug: z.string() }))
      .query(async ({ ctx, input }) => {
        const product = await ctx.prisma.product.findUnique({
          where: { slug: input.slug, deletedAt: null },
          include: { categoryRef: { select: { displayOnly: true } } },
        });
        if (!product)
          throw new NotFoundBusinessException('Product', input.slug, ErrorCodes.PRODUCT_NOT_FOUND);
        const { categoryRef, ...rest } = product;
        return { ...rest, displayOnly: categoryRef?.displayOnly ?? false };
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
