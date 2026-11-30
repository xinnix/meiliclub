import { z } from 'zod';
import { CreatePosOrderSchema } from '@meiliclub/shared';
import { router, permissionProcedure, getOrderService, getWechatService } from '../../../trpc/trpc';

/** 收银台今日单列表分页上限（门店单日单量远低于此，分页仅为防御） */
const POS_LIST_MAX_PAGE_SIZE = 50;

/** 今日单页签 → 查询条件（今日 = 本地自然日，与 Order.createdAt 比较） */
const TAB_WHERE = {
  unclaimed: { status: 'PENDING', userId: null }, // 已开单未领取
  awaiting: { status: 'PENDING', userId: { not: null } }, // 已领取待支付
  toDeliver: { status: 'PAID' }, // 已支付待交付
  done: { status: { in: ['COMPLETED', 'CANCELLED'] } }, // 已完成 / 已失效（超时关单）
} as const;

/**
 * 门店收银台（admin /pos）。编排薄、直接委托 OrderService（建单/交付）与
 * WechatService（小程序码）；无独立 NestJS service（对齐 material.router 先例）。
 * 全部 procedure 一把钥匙 pos:operate（操作台语义，不拆 read）。
 */
export const posRouter = router({
  /** 开单：校验门店营业中 + 商品在售，金额服务端权威计算，返回含明细的订单 */
  createOrder: permissionProcedure('pos', 'operate')
    .input(z.object({ data: CreatePosOrderSchema }))
    .mutation(async ({ ctx, input }) => {
      return getOrderService().createStoreOrder({
        storeId: input.data.storeId,
        items: input.data.items,
        remark: input.data.remark,
        createdById: ctx.user?.id ?? '',
      });
    }),

  /**
   * 生成领取码：scene=`o=<orderNo>`（18 字符 ≤32），落地已发布的 confirm 页（pay 模式）。
   * 即生成即返回 base64 不落库（material.generateQr 先例），可重复生成。
   */
  getClaimQr: permissionProcedure('pos', 'operate')
    .input(z.object({ orderNo: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const order = await ctx.prisma.order.findUnique({
        where: { orderNo: input.orderNo },
        select: { id: true, source: true, status: true },
      });
      if (!order || order.source !== 'STORE') throw new Error('门店订单不存在');
      if (order.status !== 'PENDING') throw new Error(`订单状态为 ${order.status}，无法生成领取码`);

      const scene = `o=${input.orderNo}`;
      const buffer = await getWechatService().generateMiniProgramCode(
        scene,
        'pages/order/confirm/index',
      );
      return { base64: buffer.toString('base64'), scene };
    }),

  /** 今日门店单分页（页签过滤），含领取状态与会员昵称 */
  listTodayOrders: permissionProcedure('pos', 'operate')
    .input(
      z.object({
        storeId: z.string().optional(),
        tab: z.enum(['unclaimed', 'awaiting', 'toDeliver', 'done', 'all']).default('all'),
        page: z.number().int().positive().optional(),
        pageSize: z.number().int().positive().max(POS_LIST_MAX_PAGE_SIZE).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const page = input.page ?? 1;
      const pageSize = input.pageSize ?? 20;

      const startToday = new Date();
      startToday.setHours(0, 0, 0, 0);

      const where: Record<string, unknown> = {
        source: 'STORE',
        createdAt: { gte: startToday },
        ...(input.storeId ? { storeId: input.storeId } : {}),
        ...(TAB_WHERE[input.tab] ?? {}),
      };

      const [items, total] = await Promise.all([
        ctx.prisma.order.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: { createdAt: 'desc' },
          include: {
            store: { select: { id: true, name: true } },
            user: { select: { id: true, nickname: true, username: true } },
            items: { include: { product: { select: { id: true, name: true } } } },
          },
        }),
        ctx.prisma.order.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  /** 轻量查询（领取码面板轮询）：状态 / 是否已领取 / 金额 / 过期时间 */
  getOrderStatus: permissionProcedure('pos', 'operate')
    .input(z.object({ orderNo: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const order = await ctx.prisma.order.findUnique({
        where: { orderNo: input.orderNo },
        select: {
          orderNo: true,
          status: true,
          userId: true,
          totalAmountFen: true,
          expireAt: true,
          paidAt: true,
          wechatShippingError: true,
          user: { select: { nickname: true, username: true } },
        },
      });
      if (!order || order.status === undefined) throw new Error('订单不存在');
      return order;
    }),

  /** 到店交付确认（PAID→COMPLETED CAS + 服务动态 + 微信自提上报，见 OrderService） */
  confirmDelivery: permissionProcedure('pos', 'operate')
    .input(z.object({ orderId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return getOrderService().confirmDelivery(input.orderId);
    }),
});
