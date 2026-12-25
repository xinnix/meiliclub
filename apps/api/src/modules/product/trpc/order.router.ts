import { z } from 'zod';
import {
  CancelRedeemOrderSchema,
  CreateOrderSchema,
  PAID_LIKE_STATUSES,
  RefundOrderSchema,
  ShipOrderSchema,
} from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import {
  getOrderService,
  getWechatPayService,
  getGiftService,
  getWechatService,
} from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';

const orderGetManySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

export const orderRouter = createCrudRouterWithCustom(
  'Order',
  {
    create: CreateOrderSchema,
    update: RefundOrderSchema,
  },
  () => ({
    getMany: permissionProcedure('order', 'read')
      .input(orderGetManySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const skip = (page - 1) * pageSize;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};

        if (input?.search) {
          where.OR = [{ orderNo: { contains: input.search, mode: 'insensitive' } }];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.order.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || { createdAt: 'desc' },
            include: {
              product: { select: { id: true, name: true, coverImage: true } },
              gift: { select: { id: true, name: true, coverImage: true } },
              contact: { select: { id: true, nickname: true, avatarUrl: true } },
              items: {
                include: {
                  product: {
                    select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
                  },
                },
              },
            },
          }),
          ctx.prisma.order.count({ where }),
        ]);

        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('order', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const order = await ctx.prisma.order.findUnique({
          where: { id: input.id },
          include: {
            product: true,
            gift: { select: { id: true, name: true, coverImage: true } },
            contact: { select: { id: true, nickname: true, avatarUrl: true, phone: true } },
            session: { select: { id: true, state: true } },
            items: {
              include: {
                product: {
                  select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
                },
              },
            },
          },
        });
        if (!order)
          throw new NotFoundBusinessException('Order', input.id, ErrorCodes.ORDER_NOT_FOUND);
        // 分账信息仅对有 settlement:read 权限的账号返回（只读记账流水，不查真实分账执行记录）
        // 判定口径与 permissionProcedure 一致：权限串命中或 super_admin 角色
        const canReadSettlement =
          ctx.user?.permissions?.includes('settlement:read') ||
          ctx.user?.roles?.some((r: any) => r?.slug === 'super_admin');
        if (!canReadSettlement) return order;
        const ledger = await ctx.prisma.profitSharingLedger.findUnique({
          where: { orderId: order.id },
        });
        return { ...order, profitSharing: { ledger } };
      }),

    createOrder: permissionProcedure('order', 'read')
      .input(CreateOrderSchema)
      .mutation(async ({ ctx, input }) => {
        return getOrderService().createOrder({
          contactId: input.contactId,
          productId: input.productId,
          items: input.items,
          sessionId: input.sessionId,
          quantity: input.quantity,
          metadata: input.metadata,
          userId: ctx.user?.id,
        });
      }),

    shipOrder: permissionProcedure('order', 'ship')
      .input(z.object({ id: z.string(), data: ShipOrderSchema }))
      .mutation(async ({ ctx, input }) => {
        const { id, data } = input;
        const order = await ctx.prisma.order.findUnique({ where: { id } });
        if (!order) throw new NotFoundBusinessException('Order', id, ErrorCodes.ORDER_NOT_FOUND);
        if (order.status !== 'PAID')
          throw new NotFoundBusinessException('Order', id, ErrorCodes.ORDER_INVALID_STATUS);

        // 履约 + 复购跟进任务排期（F7，见 OrderService.shipOrder）
        return getOrderService().shipOrder(id, data);
      }),

    refundOrder: permissionProcedure('order', 'refund')
      .input(z.object({ id: z.string(), data: RefundOrderSchema }))
      .mutation(async ({ ctx, input }) => {
        const { id, data } = input;
        const order = await ctx.prisma.order.findUnique({ where: { id } });
        if (!order) throw new NotFoundBusinessException('Order', id, ErrorCodes.ORDER_NOT_FOUND);
        if (order.status !== 'PAID')
          throw new NotFoundBusinessException('Order', id, ErrorCodes.ORDER_INVALID_STATUS);
        // 0 元单无现金可退：纯积分兑换单走取消退积分；兑换卡单本就 0 元
        if (order.totalAmountFen === 0) {
          throw new Error(
            order.source === 'POINTS_REDEEM'
              ? '积分兑换单请使用「取消退积分」，不支持微信退款'
              : '0 元订单无现金可退，不支持微信退款',
          );
        }
        // 积分换购单（POINTS_REDEEM + totalAmountFen>0）走同一微信原路退款；
        // 退款成功回调（handleRefundCallback）负责回补积分与库存

        // 先落 REFUNDING 状态，再调微信退款 API；API 失败则回滚状态
        const refunding = await getOrderService().markRefunded(
          id,
          order.totalAmountFen,
          data.refundReason,
        );

        const wechatPay = getWechatPayService();
        if (!wechatPay) {
          throw new Error('微信支付未配置，无法发起退款');
        }

        try {
          const refundNo = `WSR${order.orderNo.slice(2)}`;
          await wechatPay.refund({
            orderNo: order.orderNo,
            refundNo,
            totalAmount: order.totalAmountFen, // 分
            refundAmount: order.totalAmountFen, // 全额退款，单位：分
            reason: data.refundReason,
            // partner 模式按订单快照定位历史收款商户号，防切换配置后退不了老单
            subMchid: order.paySubMchid ?? undefined,
          });
        } catch (err: any) {
          // 微信退款失败，回滚 REFUNDING 状态
          await ctx.prisma.order.update({
            where: { id },
            data: { status: 'PAID', refundAmountFen: null, refundReason: null },
          });
          throw new Error(`微信退款失败: ${err.message}`);
        }

        return refunding;
      }),

    /** 微信运力列表（发货表单的快递公司下拉，含常用快递兜底） */
    deliveryList: permissionProcedure('order', 'read').query(async () => {
      const list = await getWechatService().getDeliveryList();
      return list.map((d) => ({ value: d.id, label: d.name }));
    }),

    /** 重试上报微信发货信息（上报失败的单：cron 之外的手动入口） */
    retryShippingSync: permissionProcedure('order', 'ship')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        const order = await ctx.prisma.order.findUnique({ where: { id: input.id } });
        if (!order)
          throw new NotFoundBusinessException('Order', input.id, ErrorCodes.ORDER_NOT_FOUND);
        if (order.status !== 'SHIPPED')
          throw new NotFoundBusinessException('Order', input.id, ErrorCodes.ORDER_INVALID_STATUS);
        return getOrderService().syncWechatShipping(input.id);
      }),

    /** 取消积分兑换单：退积分 + 回补库存（与微信退款互斥） */
    cancelRedeemOrder: permissionProcedure('order', 'cancel')
      .input(z.object({ id: z.string(), data: CancelRedeemOrderSchema }))
      .mutation(async ({ input }) => {
        return getGiftService().cancelRedeemOrder(input.id, input.data.cancelReason);
      }),

    /**
     * 0 元兑换单核销（线下提货）：凭订单号原子核销（CAS + 幂等，见 OrderService）。
     * 权限复用履约点 order:ship（对齐发货/重试同步先例），不新增权限面。
     */
    verifyRedeemOrder: permissionProcedure('order', 'ship')
      .input(z.object({ orderNo: z.string().min(1) }))
      .mutation(async ({ input }) => {
        return getOrderService().verifyRedeemOrder(input.orderNo);
      }),

    getStats: permissionProcedure('order', 'read').query(async ({ ctx }) => {
      const [totalOrders, paidOrders, totalRevenue, pendingOrders] = await Promise.all([
        ctx.prisma.order.count(),
        ctx.prisma.order.count({ where: { status: { in: [...PAID_LIKE_STATUSES] } } }),
        ctx.prisma.order.aggregate({
          _sum: { totalAmountFen: true },
          where: { status: { in: [...PAID_LIKE_STATUSES] } },
        }),
        ctx.prisma.order.count({ where: { status: 'PENDING' } }),
      ]);

      return {
        totalOrders,
        paidOrders,
        pendingOrders,
        totalRevenueFen: totalRevenue._sum.totalAmountFen ?? 0,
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
