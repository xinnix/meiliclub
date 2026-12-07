import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';

/** 单轮关单上限（10 分钟一轮；超出的下一轮继续） */
const EXPIRE_BATCH_SIZE = 50;
/** 多实例防重（10 分钟桶） */
const CRON_LOCK_TTL_MS = 120_000;

/**
 * 到店单超时关单（A-P3 / C2，方案 §十-5）：
 * 扫「到店券单 + PAID + expireAt 已过」→ 订单 CANCELLED + 券退回 ISSUED
 * （清 fulfillOrderId / claimedStoreId）→ 重新领取被幂等键放行。
 *
 * 0 元单建单即 PAID、无支付在途，不需像普通 PENDING 单那样先查微信侧状态。
 * 券状态只退回仍为 ISSUED 的行：与并发核销（订单 CAS 抢占）互斥，不会把已核销券重置。
 */
@Injectable()
export class StoreVisitExpiryService {
  private readonly logger = new Logger(StoreVisitExpiryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async handleCron(): Promise<void> {
    const bucket = Math.floor(Date.now() / (10 * 60 * 1000));
    const lock = await this.redis.acquireLock(
      `store-visit-expire:${bucket}`,
      CRON_LOCK_TTL_MS,
      1,
      0,
    );
    if (!lock) {
      this.logger.log(`到店单超时关单：已有实例在跑（lock:store-visit-expire:${bucket}），跳过`);
      return;
    }
    try {
      await this.expireDueOrders();
    } finally {
      await this.redis.releaseLock(`store-visit-expire:${bucket}`, lock);
    }
  }

  /** 扫一轮到期到店单并关单；返回关闭数量（可单测） */
  async expireDueOrders(): Promise<{ closed: number; failed: number }> {
    const orders = await this.prisma.order.findMany({
      where: {
        source: 'STORE_COUPON',
        status: 'PAID',
        fulfillType: 'STORE_VISIT',
        expireAt: { lt: new Date() },
      },
      select: { id: true, orderNo: true },
      take: EXPIRE_BATCH_SIZE,
      orderBy: { expireAt: 'asc' },
    });

    let closed = 0;
    let failed = 0;
    for (const order of orders) {
      try {
        const ok = await this.closeOrder(order.id);
        if (ok) {
          closed++;
          this.logger.log(`到店单超时关单: ${order.orderNo}`);
        }
      } catch (err) {
        failed++;
        this.logger.warn(
          `到店单 ${order.orderNo} 超时关单失败: ${err instanceof Error ? err.message : err}`,
        );
      }
    }
    return { closed, failed };
  }

  /** 单笔关单（事务）：订单 CAS PAID→CANCELLED + 券退回 ISSUED 并清门店/订单引用 */
  async closeOrder(orderId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const cancelled = await tx.order.updateMany({
        where: {
          id: orderId,
          source: 'STORE_COUPON',
          status: 'PAID',
          fulfillType: 'STORE_VISIT',
        },
        data: { status: 'CANCELLED' },
      });
      if (cancelled.count === 0) return false; // 已被核销/已关闭

      await tx.coupon.updateMany({
        where: { fulfillOrderId: orderId, status: 'ISSUED' },
        data: { status: 'ISSUED', fulfillOrderId: null, claimedStoreId: null },
      });
      return true;
    });
  }
}
