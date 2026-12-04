import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';
import { PointsService } from './points.service';
import { ORDER_EXPIRE_MS } from '../../product/services/order.service';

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
        cashPriceFen: true,
        stock: true,
      },
    });
  }

  /**
   * 积分兑换（邮寄实物）：选收货地址。
   * - 纯积分（cashPriceFen=0）：单事务内 余额校验 → 建兑换单（POINTS_REDEEM，直接 PAID，积分已结算）→
   *   库存防超卖扣减 → 跨 Contact 扣积分流水；任一步失败整体回滚。返回 status=PAID 等待管理端发货。
   * - 积分+现金（cashPriceFen>0）：同事务建 PENDING 单（totalAmountFen=现金价格，2h 过期）并扣积分，
   *   现金部分走既有 prepay → JSAPI → 回调 markPaidByOrderNo 链路；
   *   超时未支付由 cancelExpiredRedeemOrders Cron 关单回补积分与库存。
   *   口径：现金部分计入 User.totalPaidFen（会员等级依据）；不写 Contact（与小程序自主单一致）。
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

    // 积分+现金单：现金部分走 PENDING → prepay → 回调入账；纯积分单直接 PAID
    const isCashMixed = gift.cashPriceFen > 0;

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
          unitPriceFen: gift.cashPriceFen,
          totalAmountFen: gift.cashPriceFen,
          pointsCost: gift.pointsPrice,
          // PAID = 积分已结算（纯积分无支付环节）；换购单 PENDING 走 prepay/回调链路
          status: isCashMixed ? 'PENDING' : 'PAID',
          paidAt: isCashMixed ? undefined : new Date(),
          expireAt: isCashMixed ? new Date(Date.now() + ORDER_EXPIRE_MS) : undefined,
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
   * 仅 PAID/SHIPPED 可取消：COMPLETED（已核销/已确认收货）不可逆——货已交付再退积分成双重受益；
   * 更新带状态 CAS，防与核销（verifyRedeemOrder）并发时覆盖对方结果。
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
    if (order.status !== 'PAID' && order.status !== 'SHIPPED') {
      throw new BadRequestException(`订单状态为 ${order.status}，无法取消`);
    }
    // 积分+现金单（PENDING 超时由关单 Cron 处理；PAID 已产生现金）不能走纯积分退回
    if (order.totalAmountFen > 0) {
      throw new BadRequestException('积分+现金兑换单已产生现金支付，请使用「退款」走微信原路退回');
    }

    return this.prisma.$transaction(async (tx) => {
      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const nextMeta = { ...meta, cancelReason };
      // 状态 CAS：读后状态已被并发核销/取消推进时 count=0，回滚整个事务（含退积分/回补）
      const cas = await tx.order.updateMany({
        where: { id: order.id, status: { in: ['PAID', 'SHIPPED'] } },
        data: { status: 'CANCELLED', metadata: nextMeta },
      });
      if (cas.count === 0) {
        throw new BadRequestException('订单状态已变化，无法取消，请刷新后重试');
      }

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

      return { ...order, status: 'CANCELLED', metadata: nextMeta };
    });
  }
}
