import { describe, expect, it, vi } from 'vitest';
import { RedeemExpiryService } from './redeem-expiry.service';
import { OrderService } from '../../product/services/order.service';

/** 构造带 mock 依赖的 RedeemExpiryService */
function createService(
  queryError?: Error,
  queryResult?: { status: string; transactionId?: string },
) {
  const prisma: any = {
    order: {
      findMany: vi.fn(async () => [{ id: 'o1', orderNo: 'WS1' }]),
    },
  };
  const wechatPayService: any = {
    queryOrder: vi.fn(async () => {
      if (queryError) throw queryError;
      return queryResult;
    }),
  };
  const orderService: any = { cancelExpiredRedeemOrder: vi.fn(async () => ({})) };
  const service = new RedeemExpiryService(
    prisma,
    wechatPayService,
    orderService as unknown as OrderService,
  );
  return { service, prisma, wechatPayService, orderService };
}

describe('RedeemExpiryService.cancelExpiredRedeemOrders', () => {
  it('微信侧 NOTPAY → 关单', async () => {
    const { service, orderService } = createService(undefined, { status: 'NOTPAY' });

    await service.cancelExpiredRedeemOrders();

    expect(orderService.cancelExpiredRedeemOrder).toHaveBeenCalledWith('o1');
  });

  it('微信侧 CLOSED → 关单', async () => {
    const { service, orderService } = createService(undefined, { status: 'CLOSED' });

    await service.cancelExpiredRedeemOrders();

    expect(orderService.cancelExpiredRedeemOrder).toHaveBeenCalledWith('o1');
  });

  it('微信侧 SUCCESS（已付未入账）→ 跳过留给回调', async () => {
    const { service, orderService } = createService(undefined, {
      status: 'SUCCESS',
      transactionId: 'wx_tx_1',
    });

    await service.cancelExpiredRedeemOrders();

    expect(orderService.cancelExpiredRedeemOrder).not.toHaveBeenCalled();
  });

  it('查询返回「订单不存在」（从未成功 prepay）→ 安全关单', async () => {
    const { service, orderService } = createService(new Error('查询订单状态失败: 订单不存在'));

    await service.cancelExpiredRedeemOrders();

    expect(orderService.cancelExpiredRedeemOrder).toHaveBeenCalledWith('o1');
  });

  it('支付未配置 → 直接关单', async () => {
    const { service, orderService } = createService(
      new Error('微信支付未配置，请在管理后台「系统设置 → 平台参数 → 微信支付」完成配置'),
    );

    await service.cancelExpiredRedeemOrders();

    expect(orderService.cancelExpiredRedeemOrder).toHaveBeenCalledWith('o1');
  });

  it('查询其他失败（网络等）→ 保守跳过', async () => {
    const { service, orderService } = createService(new Error('connect timeout'));

    await service.cancelExpiredRedeemOrders();

    expect(orderService.cancelExpiredRedeemOrder).not.toHaveBeenCalled();
  });
});
