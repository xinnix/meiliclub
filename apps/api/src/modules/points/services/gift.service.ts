import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@wesale/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';
import { PointsService } from './points.service';

/**
 * 积分礼品与兑换编排。
 * 兑换语义：单事务内完成 余额校验 → 建兑换单（POINTS_REDEEM，直接 PAID，积分已结算）→
 * 库存防超卖扣减 → 跨 Contact 扣积分流水；任一步失败整体回滚。
 */
@Injectable()
export class GiftService {
  private readonly logger = new Logger(GiftService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orderNoService: OrderNoService,
    private readonly pointsService: PointsService,
  ) {}

  /** 小程序礼品列表：仅上架未删，按 sort 升序 */
  listActive(query: { page?: string; limit?: string; category?: string }) {
    return this.prisma.gift.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        ...(query.category ? { category: query.category } : {}),
      },
      orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        name: true,
        description: true,
        coverImage: true,
        category: true,
        pointsPrice: true,
        stock: true,
      },
    });
  }

  /**
   * 积分兑换（邮寄实物）：选收货地址，纯积分结算。
   * 返回的订单 status=PAID 表示积分已结算，等待管理端发货。
   */
  async redeem(userId: string, dto: { giftId: string; addressId: string }) {
    const gift = await this.prisma.gift.findFirst({
      where: { id: dto.giftId, status: 'ACTIVE', deletedAt: null },
    });
    if (!gift) throw new NotFoundException('礼品不存在或已下架');

    const address = await this.prisma.address.findFirst({
      where: { id: dto.addressId, userId, deletedAt: null },
    });
    if (!address) throw new NotFoundException('收货地址不存在');

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { pointsBalance: true },
    });
    if (!user) throw new BadRequestException('用户不存在');
    if (user.pointsBalance < gift.pointsPrice) throw new BadRequestException('积分余额不足');

    const orderNo = await this.orderNoService.generate();

    return this.prisma.$transaction(async (tx) => {
      // 库存防超卖：条件扣减，count===0 → 回滚整个事务（含积分流水）
      const stockRes = await tx.gift.updateMany({
        where: { id: gift.id, stock: { gte: 1 } },
        data: { stock: { decrement: 1 } },
      });
      if (stockRes.count === 0) throw new BadRequestException('礼品库存不足');

      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'POINTS_REDEEM',
          userId,
          giftId: gift.id,
          quantity: 1,
          unitPriceFen: 0,
          totalAmountFen: 0,
          pointsCost: gift.pointsPrice,
          // PAID = 积分已结算（无支付环节，不走 PENDING/prepay 链路）
          status: 'PAID',
          paidAt: new Date(),
          addressSnapshot: {
            receiver: address.receiver,
            phone: address.phone,
            province: address.province,
            city: address.city,
            district: address.district,
            detail: address.detail,
          },
          metadata: { giftName: gift.name, giftCoverImage: gift.coverImage },
        },
        include: { gift: { select: { id: true, name: true, coverImage: true } } },
      });

      await this.pointsService.spend(tx, {
        userId,
        amount: gift.pointsPrice,
        reason: `兑换礼品：${gift.name}`,
        reasonCode: 'ORDER_REDEEM',
        idempotencyKey: `ORDER_REDEEM:${order.id}`,
        refOrderId: order.id,
      });

      return order;
    });
  }

  /** 用户兑换记录（含物流信息），createdAt desc 分页 */
  async listRedeemOrders(userId: string, query: { page?: string; limit?: string }) {
    const page = Math.max(1, Number.parseInt(query.page || '', 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit || '', 10) || 10));

    const where = { userId, source: 'POINTS_REDEEM' as const };
    const [total, list] = await this.prisma.$transaction([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { gift: { select: { id: true, name: true, coverImage: true } } },
      }),
    ]);

    return {
      data: list,
      total,
      page,
      pageSize: limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * 取消兑换单（管理端）：退积分 + 回补库存。
   * 幂等键 `ORDER_REDEEM_REFUND:${orderId}`，重复执行不重复退。
   */
  async cancelRedeemOrder(orderId: string, cancelReason: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { gift: { select: { id: true } } },
    });
    if (!order) throw new NotFoundException('订单不存在');
    if (order.source !== 'POINTS_REDEEM') {
      throw new BadRequestException('仅积分兑换单可取消退积分');
    }
    if (order.status !== 'PAID' && order.status !== 'SHIPPED' && order.status !== 'COMPLETED') {
      throw new BadRequestException(`订单状态为 ${order.status}，无法取消`);
    }

    return this.prisma.$transaction(async (tx) => {
      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const updated = await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'CANCELLED',
          metadata: { ...meta, cancelReason },
        },
      });

      // 回补库存（礼品可能已被软删，关系仍在则照常回补）
      if (order.giftId) {
        await tx.gift.updateMany({
          where: { id: order.giftId },
          data: { stock: { increment: order.quantity } },
        });
      }

      // 回补积分（原扣减流水在 userId 上，幂等：已回补过则跳过）
      const spendLedger = await tx.pointsLedger.findFirst({
        where: { refOrderId: order.id, reasonCode: 'ORDER_REDEEM' },
      });
      if (spendLedger && spendLedger.userId) {
        const refundKey = `ORDER_REDEEM_REFUND:${order.id}`;
        const exists = await tx.pointsLedger.findUnique({ where: { idempotencyKey: refundKey } });
        if (!exists) {
          await this.pointsService.earn(tx, {
            userId: spendLedger.userId,
            delta: -spendLedger.delta,
            reason: '兑换取消退回积分',
            reasonCode: 'ORDER_REDEEM_REFUND',
            idempotencyKey: refundKey,
            refOrderId: order.id,
          });
        }
      }

      return updated;
    });
  }
}
