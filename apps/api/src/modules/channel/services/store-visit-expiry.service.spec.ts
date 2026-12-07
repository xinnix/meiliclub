import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreVisitExpiryService } from './store-visit-expiry.service';

/**
 * 超时关单（方案 §十-5）：
 * - 只扫「STORE_COUPON + PAID + 已过 expireAt」的到店单
 * - 订单 CAS PAID→CANCELLED，券退回 ISSUED 并清 fulfillOrderId/claimedStoreId
 * - 已核销（CAS 失败）不触碰券
 */
function createCtx() {
  const prisma: any = {
    order: {
      findMany: vi.fn(async () => [{ id: 'o1', orderNo: 'WS20261207ABC001' }]),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    coupon: { updateMany: vi.fn(async () => ({ count: 1 })) },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const redis = {
    acquireLock: vi.fn(async () => 'lock-value'),
    releaseLock: vi.fn(async () => true),
  };
  const service = new StoreVisitExpiryService(prisma, redis as any);
  return { service, prisma, redis };
}

describe('StoreVisitExpiryService', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('扫描条件只命中到店券单 + PAID + 已过期', async () => {
    await ctx.service.expireDueOrders();

    expect(ctx.prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          source: 'STORE_COUPON',
          status: 'PAID',
          fulfillType: 'STORE_VISIT',
          expireAt: { lt: expect.any(Date) },
        }),
      }),
    );
  });

  it('关单：订单 CANCELLED + 券退回并清门店/订单引用', async () => {
    const result = await ctx.service.expireDueOrders();

    expect(result).toEqual({ closed: 1, failed: 0 });
    expect(ctx.prisma.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', source: 'STORE_COUPON', status: 'PAID', fulfillType: 'STORE_VISIT' },
      data: { status: 'CANCELLED' },
    });
    expect(ctx.prisma.coupon.updateMany).toHaveBeenCalledWith({
      where: { fulfillOrderId: 'o1', status: 'ISSUED' },
      data: { status: 'ISSUED', fulfillOrderId: null, claimedStoreId: null },
    });
  });

  it('已核销单（CAS count=0）：不触碰券', async () => {
    ctx.prisma.order.updateMany.mockResolvedValue({ count: 0 });

    const result = await ctx.service.expireDueOrders();

    expect(result).toEqual({ closed: 0, failed: 0 });
    expect(ctx.prisma.coupon.updateMany).not.toHaveBeenCalled();
  });

  it('cron 入口持 Redis 锁并在结束后释放', async () => {
    await ctx.service.handleCron();

    expect(ctx.redis.acquireLock).toHaveBeenCalled();
    expect(ctx.redis.releaseLock).toHaveBeenCalled();
  });

  it('拿不到锁时跳过本轮', async () => {
    ctx.redis.acquireLock.mockResolvedValue(null);

    await ctx.service.handleCron();

    expect(ctx.prisma.order.findMany).not.toHaveBeenCalled();
    expect(ctx.redis.releaseLock).not.toHaveBeenCalled();
  });
});
