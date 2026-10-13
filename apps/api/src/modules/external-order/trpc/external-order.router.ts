import { z } from 'zod';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';

const externalOrderGetManySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
    // StandardListPage filterFields 平铺通道（dataProvider filterValues 直传顶层）
    status: z.string().optional(),
    platform: z.string().optional(),
  })
  .optional();

/**
 * 公域订单 admin 路由：只读（列表/详情/统计），导入走 REST multipart。
 * 全部关闭内置 CRUD，权限点 externalOrder:read。
 */
export const externalOrderRouter = createCrudRouterWithCustom(
  'ExternalOrder',
  {},
  () => ({
    getMany: permissionProcedure('externalOrder', 'read')
      .input(externalOrderGetManySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const skip = (page - 1) * pageSize;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};

        if (input?.status) where.status = input.status;
        if (input?.platform) where.platform = input.platform;

        if (input?.search) {
          where.OR = [
            { externalOrderNo: { contains: input.search, mode: 'insensitive' } },
            { parentExternalOrderNo: { contains: input.search } },
            { buyerPhone: { contains: input.search } },
            { skuName: { contains: input.search } },
          ];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.externalOrder.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || { createdAt: 'desc' },
            include: {
              redeemedByUser: { select: { id: true, username: true, nickname: true, phone: true } },
            },
          }),
          ctx.prisma.externalOrder.count({ where }),
        ]);

        return { items, total, page, pageSize };
      }),

    getOne: permissionProcedure('externalOrder', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        return ctx.prisma.externalOrder.findUnique({
          where: { id: input.id },
          include: {
            redeemedByUser: { select: { id: true, username: true, nickname: true, phone: true } },
          },
        });
      }),

    getStats: permissionProcedure('externalOrder', 'read')
      .input(z.void().optional())
      .query(async ({ ctx }) => {
        const [total, pending, redeemed, agg] = await Promise.all([
          ctx.prisma.externalOrder.count(),
          ctx.prisma.externalOrder.count({ where: { status: 'PENDING' } }),
          ctx.prisma.externalOrder.count({ where: { status: 'REDEEMED' } }),
          ctx.prisma.externalOrder.aggregate({ _sum: { paidAmountFen: true } }),
        ]);
        return {
          total,
          pending,
          redeemed,
          totalPaidAmountFen: agg._sum.paidAmountFen ?? 0,
        };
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
