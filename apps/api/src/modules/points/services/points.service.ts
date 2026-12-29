import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { MembershipService } from './membership.service';

/** 发分倍率配置 key（SystemSetting KV，默认每 1 元得 1 分） */
export const POINTS_EARN_RATE_KEY = 'POINTS_EARN_RATE_PER_YUAN';

interface EarnParams {
  userId: string;
  delta: number; // > 0
  reason: string; // 人类可读
  reasonCode: string;
  idempotencyKey: string; // ${reasonCode}:${业务键}
  refOrderId?: string;
  metadata?: Prisma.InputJsonValue;
}

/**
 * 积分记账核心。积分属于小程序 User：
 * PointsLedger 是唯一事实源，User.pointsBalance 是同事务内维护的读优化快照——
 * 所有余额变更必须经由本服务（条件守卫 + 流水），任何地方不得直写余额。
 * 一致性核对：`SUM(delta) per user === pointsBalance`。
 */
@Injectable()
export class PointsService {
  private readonly logger = new Logger(PointsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly membershipService: MembershipService,
  ) {}

  // ─── 入账 ────────────────────────────────────────────────────

  /**
   * 幂等入账（须在事务内调用）：先 increment 余额读回快照，再写流水。
   * 流水 idempotencyKey 唯一冲突 → 抛错令整个事务回滚（增量随之撤销）；
   * 重复入账的入口（如微信回调重放）应由调用方状态机先行拦截。
   */
  async earn(tx: Prisma.TransactionClient, params: EarnParams) {
    const updated = await tx.user.update({
      where: { id: params.userId },
      data: { pointsBalance: { increment: params.delta } },
    });
    try {
      return await tx.pointsLedger.create({
        data: {
          userId: params.userId,
          delta: params.delta,
          balanceAfter: updated.pointsBalance,
          reason: params.reason,
          reasonCode: params.reasonCode,
          idempotencyKey: params.idempotencyKey,
          refOrderId: params.refOrderId,
          metadata: params.metadata,
        },
      });
    } catch (error: any) {
      if (error?.code === 'P2002') {
        throw new Error(`积分重复入账: ${params.idempotencyKey}`);
      }
      throw error;
    }
  }

  /**
   * 支付成功发分（markPaidByOrderNo 事务内调用）。
   * 订单无 userId（如后台手工单未关联用户）→ 记日志跳过。
   */
  async earnForOrder(
    tx: Prisma.TransactionClient,
    order: { id: string; userId?: string | null; totalAmountFen: number },
  ) {
    if (!order.userId) {
      this.logger.warn(`订单 ${order.id} 无关联用户，跳过积分发放`);
      return null;
    }

    const rate = Number(this.settings.get(POINTS_EARN_RATE_KEY) ?? 1) || 1;
    const delta = Math.floor((order.totalAmountFen / 100) * rate);
    if (delta <= 0) return null;

    return this.earn(tx, {
      userId: order.userId,
      delta,
      reason: '订单奖励',
      reasonCode: 'ORDER_PAID',
      idempotencyKey: `ORDER_PAID:${order.id}`,
      refOrderId: order.id,
    });
  }

  /**
   * 订单退款撤回支付所得积分（handleRefundCallback 事务内调用）：
   * - 仅当该订单曾发过 ORDER_PAID 积分时执行，按退款比例回扣（全额退款 = 全额撤回）；
   * - 幂等键 ORDER_REFUND_REVOKE:${order.id}（防重放）；
   * - 允许余额为负（对齐 N6 退货回收口径），避免用户已消费积分时阻断微信退款入账。
   */
  async revokeForOrderRefund(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      userId: string;
      refundAmountFen: number;
      originTotalFen: number;
    },
  ) {
    if (!params.userId || params.refundAmountFen <= 0) return null;
    const paidLedger = await tx.pointsLedger.findFirst({
      where: { refOrderId: params.orderId, reasonCode: 'ORDER_PAID' },
      select: { delta: true },
    });
    if (!paidLedger || paidLedger.delta <= 0) return null;

    const idempotencyKey = `ORDER_REFUND_REVOKE:${params.orderId}`;
    const existing = await tx.pointsLedger.findUnique({ where: { idempotencyKey } });
    if (existing) return existing;

    const revokeDelta =
      params.originTotalFen <= 0 || params.refundAmountFen >= params.originTotalFen
        ? paidLedger.delta
        : Math.floor((paidLedger.delta * params.refundAmountFen) / params.originTotalFen);
    if (revokeDelta <= 0) return null;

    const updated = await tx.user.update({
      where: { id: params.userId },
      data: { pointsBalance: { decrement: revokeDelta } },
      select: { pointsBalance: true },
    });

    return tx.pointsLedger.create({
      data: {
        userId: params.userId,
        delta: -revokeDelta,
        balanceAfter: updated.pointsBalance,
        reason: '订单退款撤回奖励积分',
        reasonCode: 'ORDER_REFUND_REVOKE',
        idempotencyKey,
        refOrderId: params.orderId,
      },
    });
  }

  // ─── 扣减 ────────────────────────────────────────────────────

  /**
   * 守卫扣减（须在事务内调用）：条件 updateMany 守卫余额下限，
   * count===0 → 抛错回滚整个事务（防并发负余额）。
   */
  async spend(
    tx: Prisma.TransactionClient,
    params: {
      userId: string;
      amount: number; // > 0
      reason: string;
      reasonCode: string;
      idempotencyKey: string;
      refOrderId?: string;
    },
  ) {
    const res = await tx.user.updateMany({
      where: { id: params.userId, pointsBalance: { gte: params.amount } },
      data: { pointsBalance: { decrement: params.amount } },
    });
    if (res.count === 0) {
      throw new BadRequestException('积分余额不足');
    }
    const updated = await tx.user.findUnique({
      where: { id: params.userId },
      select: { pointsBalance: true },
    });

    return tx.pointsLedger.create({
      data: {
        userId: params.userId,
        delta: -params.amount,
        balanceAfter: updated!.pointsBalance,
        reason: params.reason,
        reasonCode: params.reasonCode,
        idempotencyKey: params.idempotencyKey,
        refOrderId: params.refOrderId,
      },
    });
  }

  /**
   * 撤销扣回（须在事务内调用）：无条件减余额——允许扣成负数（2026-11-30 拍板 N6），
   * 只用于跨系统事实撤销（一物一码退货回收），不做余额守卫；后续入账自然抵扣。
   * 幂等键用撤销事件 id：唯一冲突 → 抛错令整个事务回滚（decrement 一并撤销）。
   * 重放应由调用方的收件箱 eventId 幂等先行拦截（见 ItemcodeClaimService），
   * 本分支只在并发竞态下触发——恰好一笔扣回生效，另一笔整体回滚。
   */
  async revokeDeduct(
    tx: Prisma.TransactionClient,
    params: {
      userId: string;
      amount: number; // > 0
      reason: string;
      idempotencyKey: string;
      metadata?: Prisma.InputJsonValue;
    },
  ): Promise<void> {
    const updated = await tx.user.update({
      where: { id: params.userId },
      data: { pointsBalance: { decrement: params.amount } },
      select: { pointsBalance: true },
    });
    try {
      await tx.pointsLedger.create({
        data: {
          userId: params.userId,
          delta: -params.amount,
          balanceAfter: updated.pointsBalance,
          reason: params.reason,
          reasonCode: 'ITEMCODE_CLAIM_REVOKED',
          idempotencyKey: params.idempotencyKey,
          metadata: params.metadata,
        },
      });
    } catch (error: any) {
      if (error?.code === 'P2002') {
        // 重复投递的撤销事件：余额已被扣过一次，不能再扣——抛错回滚本次 decrement
        throw new Error(`积分重复扣回: ${params.idempotencyKey}`);
      }
      throw error;
    }
  }

  /**
   * 管理端手动调分（自开事务）：delta>0 入账 / delta<0 守卫扣减。
   * 未提供 idempotencyKey 时服务端生成——每次点击都是一笔有意的流水。
   */
  async adjust(params: { userId: string; delta: number; reason: string; idempotencyKey?: string }) {
    const idempotencyKey =
      params.idempotencyKey ||
      `ADMIN_ADJUST:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    return this.prisma.$transaction(async (tx) => {
      if (params.delta > 0) {
        const ledger = await this.earn(tx, {
          userId: params.userId,
          delta: params.delta,
          reason: params.reason,
          reasonCode: 'ADMIN_ADJUST',
          idempotencyKey,
        });
        return { ledger, balanceAfter: ledger.balanceAfter };
      }

      // 负向调整：守卫扣减
      const res = await tx.user.updateMany({
        where: { id: params.userId, pointsBalance: { gte: -params.delta } },
        data: { pointsBalance: { decrement: -params.delta } },
      });
      if (res.count === 0) {
        throw new BadRequestException('积分余额不足，无法扣减');
      }
      const updated = await tx.user.findUniqueOrThrow({
        where: { id: params.userId },
        select: { pointsBalance: true },
      });
      const ledger = await tx.pointsLedger.create({
        data: {
          userId: params.userId,
          delta: params.delta,
          balanceAfter: updated.pointsBalance,
          reason: params.reason,
          reasonCode: 'ADMIN_ADJUST',
          idempotencyKey,
        },
      });
      return { ledger, balanceAfter: ledger.balanceAfter };
    });
  }

  // ─── 查询 ────────────────────────────────────────────────────

  /** 用户积分摘要：余额 + 成长值/等级快照 + 下一等级进度 */
  async getSummaryForUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { pointsBalance: true, totalPaidFen: true },
    });
    if (!user) throw new BadRequestException('用户不存在');

    const membership = await this.membershipService.getMembershipForUser(userId);

    return {
      pointsBalance: user.pointsBalance,
      totalPaidFen: user.totalPaidFen,
      level: membership?.level ?? null,
      nextLevel: membership?.nextLevel ?? null,
      cycleGrowthValue: membership?.cycleGrowthValue ?? 0,
      lifetimeGrowthValue: membership?.lifetimeGrowthValue ?? 0,
      cycleEndAt: membership?.cycleEndAt ?? null,
      nextGapGrowth: membership?.nextGapGrowth ?? null,
    };
  }

  /** 用户积分流水，createdAt desc 分页 */
  async listLedgerForUser(
    userId: string,
    query: { page?: number; limit?: number; reasonCode?: string },
  ) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 10));

    const where: Prisma.PointsLedgerWhereInput = {
      userId,
      ...(query.reasonCode ? { reasonCode: query.reasonCode } : {}),
    };
    const [total, list] = await this.prisma.$transaction([
      this.prisma.pointsLedger.count({ where }),
      this.prisma.pointsLedger.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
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
}
