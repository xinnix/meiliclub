import { z } from 'zod';
import {
  AreaCodeStatusSchema,
  CreateAreaCodeSchema,
  UpdateAreaCodeSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure, getAreaCodeService } from '../../../trpc/trpc';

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
 * 区域码管理（扫码就近匹配门店）
 * 手写 router：create 由服务端生成 code、getQr 按需出二维码，工厂无法覆盖
 */
export const areaCodeRouter = router({
  getMany: permissionProcedure('areacode', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      // StandardListPage 的搜索字段经 dataProvider 落在 where.search（contains），
      // 兼容直接传 input.search 的旧形状；剥离非 Prisma 键避免验证错误
      const search =
        input?.search ?? (typeof where.search === 'string' ? where.search : where.search?.contains);
      delete where.search;
      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { code: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [items, total] = await Promise.all([
        ctx.prisma.areaCode.findMany({
          where,
          include: {
            _count: { select: { scans: true } },
            store: { select: { id: true, name: true } },
          },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ createdAt: 'desc' }],
        }),
        ctx.prisma.areaCode.count({ where }),
      ]);
      return {
        items: items.map(({ _count, store, ...item }) => ({
          ...item,
          scanCount: _count.scans,
          storeName: store?.name ?? null,
        })),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      };
    }),

  getOne: permissionProcedure('areacode', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.prisma.areaCode.findUnique({
        where: { id: input.id },
        include: { store: { select: { id: true, name: true } } },
      });
    }),

  create: permissionProcedure('areacode', 'create')
    .input(z.object({ data: CreateAreaCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getAreaCodeService().createAreaCode(input.data, ctx.user?.id);
    }),

  update: permissionProcedure('areacode', 'update')
    .input(z.object({ id: z.string(), data: UpdateAreaCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getAreaCodeService().updateAreaCode(input.id, input.data, ctx.user?.id);
    }),

  delete: permissionProcedure('areacode', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getAreaCodeService().removeAreaCode(input.id);
    }),

  deleteMany: permissionProcedure('areacode', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ input }) => {
      return getAreaCodeService().removeMany(input.ids);
    }),

  setStatus: permissionProcedure('areacode', 'update')
    .input(z.object({ id: z.string(), status: AreaCodeStatusSchema }))
    .mutation(async ({ ctx, input }) => {
      return getAreaCodeService().setStatus(input.id, input.status, ctx.user?.id);
    }),

  /** 按需生成落地页二维码 PNG dataURL（即生成即下载不落库） */
  getQr: permissionProcedure('areacode', 'read')
    .input(z.object({ code: z.string() }))
    .mutation(async ({ input }) => {
      return getAreaCodeService().getQr(input.code);
    }),

  /** 批量生成固定门店码（一店一张幂等；候选=营业中且绑定启用中活码） */
  batchCreateForStores: permissionProcedure('areacode', 'create')
    .input(z.object({}).optional())
    .mutation(({ ctx }) => getAreaCodeService().batchCreateForStores(ctx.user?.id)),
});
