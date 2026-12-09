import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type { StaffRedeemAddress } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';
import { PointsService } from './points.service';
import { ORDER_EXPIRE_MS } from '../../product/services/order.service';

/**
 * 积分礼品与兑换编排。
 * 兑换语义：单事务内完成 余额校验 → 建兑换单（POINTS_REDEEM，直接 PAID，积分已结算）→
 * 库存防超卖扣减 → 跨 Contact 扣积分流水；任一步失败整体回滚。
 * 钱包维度（D5-B，拆分方案 §4.10）：walletType=CUSTOMER 走顾客 User.pointsBalance/PointsLedger
 * （既有路径零改动）；walletType=STAFF 走 staff_points_accounts/staff_points_ledger
 * （员工销售积分，纯积分礼品、无支付环节，userId 为空、单挂 staffExtId）。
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

  /**
   * 员工钱包兑换（D5-B，拍板③：复用兑换单/库存/关单回补全流程，只换钱包）：
   * - 纯积分限定（cashPriceFen>0 拒绝）：员工钱包无支付环节，直接 PAID；
   * - 单挂 walletType=STAFF + staffExtId（userId 为空，不进顾客维度的任何统计口径）；
   * - 支付账户由调用方按会话解析传入（staff_points_accounts 候选，expert 优先排序）；
   *   事务内逐个条件扣减（balance gte 价差的 CAS），首个成功者为支付账户，
   *   全部失败 → 余额不足（并发下单安全，扣减即校验）；
   * - 流水：staff_points_ledger REDEEM 行，credentialId=兑换单号（幂等键，schema 口径）、
   *   sourceId=订单 id、balanceAfter 连续；取消回补走 refundStaffRedeemPoints。
   */
  async redeemForStaff(params: {
    staffExtId: number;
    /** 支付候选账户（已按 expert 优先排序；调用方从员工会话 identities 解析） */
    candidates: Array<{ id: string; identityType: string }>;
    giftId: string;
    address: StaffRedeemAddress;
  }) {
    const gift = await this.prisma.gift.findFirst({
      where: { id: params.giftId, status: 'ACTIVE', deletedAt: null },
    });
    if (!gift) throw new NotFoundException('礼品不存在或已下架');
    if (gift.cashPriceFen > 0) {
      throw new BadRequestException('员工积分钱包暂不支持积分+现金礼品');
    }
    if (params.candidates.length === 0) {
      throw new BadRequestException('暂无员工积分账户');
    }

    const orderNo = await this.orderNoService.generate();

    return this.prisma.$transaction(async (tx) => {
      // 库存防超卖：与顾客单同款条件扣减
      const stockRes = await tx.gift.updateMany({
        where: { id: gift.id, stock: { gte: 1 } },
        data: { stock: { decrement: 1 } },
      });
      if (stockRes.count === 0) throw new BadRequestException('礼品库存不足');

      // 支付账户：逐候选条件扣减，count=0 余额不够换下一个
      let payerId: string | null = null;
      let payerBalanceAfter = 0;
      for (const candidate of params.candidates) {
        const res = await tx.staffPointsAccount.updateMany({
          where: { id: candidate.id, balance: { gte: gift.pointsPrice } },
          data: { balance: { decrement: gift.pointsPrice } },
        });
        if (res.count === 1) {
          const updated = await tx.staffPointsAccount.findUnique({
            where: { id: candidate.id },
            select: { balance: true },
          });
          payerId = candidate.id;
          payerBalanceAfter = updated!.balance;
          break;
        }
      }
      if (!payerId) throw new BadRequestException('积分余额不足');

      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'POINTS_REDEEM',
          walletType: 'STAFF',
          staffExtId: params.staffExtId,
          giftId: gift.id,
          quantity: 1,
          unitPriceFen: 0,
          totalAmountFen: 0,
          pointsCost: gift.pointsPrice,
          status: 'PAID',
          paidAt: new Date(),
          addressSnapshot: { ...params.address },
          metadata: { giftName: gift.name, giftCoverImage: gift.coverImage },
        },
        include: { gift: { select: { id: true, name: true, coverImage: true } } },
      });

      await tx.staffPointsLedger.create({
        data: {
          accountId: payerId,
          type: 'REDEEM',
          amount: -gift.pointsPrice,
          balanceAfter: payerBalanceAfter,
          credentialId: orderNo,
          sourceId: order.id,
        },
      });

      return order;
    });
  }

  /** 员工兑换记录（walletType=STAFF 按 staffExtId 归属本人），createdAt desc 分页 */
  async listRedeemOrdersForStaff(staffExtId: number, query: { page?: string; limit?: string }) {
    const page = Math.max(1, Number.parseInt(query.page || '', 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit || '', 10) || 10));

    const where = {
      staffExtId,
      walletType: 'STAFF' as const,
      source: 'POINTS_REDEEM' as const,
    };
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

      // 回补积分按钱包分流（D5-B）：STAFF 回员工 staff_points_ledger；顾客走原路径不动
      if (order.walletType === 'STAFF') {
        await this.refundStaffRedeemPoints(tx, order.id);
      } else {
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
      }

      return { ...order, status: 'CANCELLED', metadata: nextMeta };
    });
  }

  /**
   * STAFF 兑换单回补员工积分（取消/超时关单共用；WalletType=STAFF 专用，顾客路径不经过）。
   * 原扣减按 sourceId=orderId 找 REDEEM 行；回补 = EARN 正数额，
   * credentialId `ORDER_REDEEM_REFUND:<orderId>` 全局唯一 → 重复执行不重复退。
   * 供本类 cancelRedeemOrder 与 ProductModule（订单超时关单/退款回调）事务内复用。
   */
  async refundStaffRedeemPoints(tx: Prisma.TransactionClient, orderId: string) {
    const spendLedger = await tx.staffPointsLedger.findFirst({
      where: { sourceId: orderId, type: 'REDEEM' },
    });
    if (!spendLedger) return;

    const refundKey = `ORDER_REDEEM_REFUND:${orderId}`;
    const exists = await tx.staffPointsLedger.findUnique({ where: { credentialId: refundKey } });
    if (exists) return;

    const refundAmount = -spendLedger.amount; // REDEEM 为负，回补为正
    const updated = await tx.staffPointsAccount.update({
      where: { id: spendLedger.accountId },
      data: { balance: { increment: refundAmount } },
    });
    await tx.staffPointsLedger.create({
      data: {
        accountId: spendLedger.accountId,
        type: 'EARN',
        amount: refundAmount,
        balanceAfter: updated.balance,
        credentialId: refundKey,
        sourceId: orderId,
      },
    });
  }
}
