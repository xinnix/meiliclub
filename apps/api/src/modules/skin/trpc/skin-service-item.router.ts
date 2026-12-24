import { z } from 'zod';
import { TRPCError } from '@trpc/server';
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

/** 分类存在性校验并返回名称（保存时同步写入旧 category 文本字段） */
async function resolveCategory(prisma: any, categoryId: string) {
  const category = await prisma.serviceCategory.findFirst({
    where: { id: categoryId, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!category) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: '服务分类不存在' });
  }
  return category;
}

/** 校验适用门店 id 均存在且未软删 */
async function assertStoresExist(prisma: any, storeIds: string[]) {
  const unique = Array.from(new Set(storeIds));
  if (unique.length === 0) return;
  const count = await prisma.store.count({
    where: { id: { in: unique }, deletedAt: null },
  });
  if (count !== unique.length) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: '适用门店中包含不存在的门店' });
  }
}

/**
 * 事务内全量重写服务的适用门店（storeIds 顺序即 sort）。
 * 适用门店 = StoreServiceItem ACTIVE 行；传空数组表示清空（回落到「未配置不限制」）。
 */
export async function syncStoreServiceItems(
  tx: any,
  serviceItemId: string,
  storeIds: string[],
): Promise<void> {
  await tx.storeServiceItem.deleteMany({ where: { serviceItemId } });
  const unique = Array.from(new Set(storeIds));
  if (unique.length === 0) return;
  await tx.storeServiceItem.createMany({
    data: unique.map((storeId, index) => ({
      storeId,
      serviceItemId,
      sort: index,
      status: 'ACTIVE',
    })),
  });
}

/** 列表/详情出参统一补充：二级分类名、一级分类 id、适用门店 id 与数量 */
export function toServiceItemView(item: any) {
  const { storeLinks, categoryRef, ...rest } = item;
  const links = (storeLinks ?? []) as Array<{ storeId: string }>;
  return {
    ...rest,
    categoryName: categoryRef?.name ?? null,
    parentCategoryId: categoryRef?.parentId ?? null,
    storeIds: links.map((l) => l.storeId),
    storeCount: links.length,
  };
}

/**
 * 测肤到店服务项目（A-P3）：软测肤报告「到店项目」推荐的运营配置。
 * - getMany/getOne：软删过滤 + 分类/适用门店聚合视图；
 * - create/update：手写（校验分类与门店 → 同步旧 category 文本 → 事务内 sync StoreServiceItem）；
 * - delete/deleteMany：软删。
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
            { categoryRef: { name: { contains: search, mode: 'insensitive' } } },
          ];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.skinServiceItem.findMany({
            where,
            include: {
              categoryRef: { select: { id: true, name: true, parentId: true } },
              storeLinks: { where: { status: 'ACTIVE' }, select: { storeId: true } },
            },
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'desc' }],
          }),
          ctx.prisma.skinServiceItem.count({ where }),
        ]);
        return {
          items: items.map(toServiceItemView),
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      }),

    getOne: permissionProcedure('skinServiceItem', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const item = await ctx.prisma.skinServiceItem.findFirst({
          where: { id: input.id, deletedAt: null },
          include: {
            categoryRef: { select: { id: true, name: true, parentId: true } },
            storeLinks: { where: { status: 'ACTIVE' }, select: { storeId: true } },
          },
        });
        if (!item) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '服务项目不存在' });
        }
        return toServiceItemView(item);
      }),

    create: permissionProcedure('skinServiceItem', 'create')
      .input(z.object({ data: CreateSkinServiceItemSchema }))
      .mutation(async ({ ctx, input }) => {
        const { storeIds, categoryId, ...rest } = input.data;
        const category = categoryId ? await resolveCategory(ctx.prisma, categoryId) : null;
        if (storeIds) await assertStoresExist(ctx.prisma, storeIds);

        return ctx.prisma.$transaction(async (tx: any) => {
          const item = await tx.skinServiceItem.create({
            data: {
              ...rest,
              ...(categoryId !== undefined ? { categoryId } : {}),
              ...(category ? { category: category.name } : {}),
              ...(ctx.user?.id ? { createdById: ctx.user.id, updatedById: ctx.user.id } : {}),
            },
          });
          if (storeIds) await syncStoreServiceItems(tx, item.id, storeIds);
          return item;
        });
      }),

    update: permissionProcedure('skinServiceItem', 'update')
      .input(z.object({ id: z.string(), data: UpdateSkinServiceItemSchema }))
      .mutation(async ({ ctx, input }) => {
        const { storeIds, categoryId, ...rest } = input.data;
        const category = categoryId ? await resolveCategory(ctx.prisma, categoryId) : null;
        if (storeIds) await assertStoresExist(ctx.prisma, storeIds);

        return ctx.prisma.$transaction(async (tx: any) => {
          const item = await tx.skinServiceItem.update({
            where: { id: input.id },
            data: {
              ...rest,
              ...(categoryId !== undefined ? { categoryId } : {}),
              ...(category ? { category: category.name } : {}),
              ...(ctx.user?.id ? { updatedById: ctx.user.id } : {}),
            },
          });
          if (storeIds) await syncStoreServiceItems(tx, input.id, storeIds);
          return item;
        });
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
    includeGetOne: false,
    includeCreate: false,
    includeUpdate: false,
    includeDelete: false,
    includeDeleteMany: false,
  },
);
