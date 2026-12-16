import { describe, expect, it, vi } from 'vitest';
import { OrderExpiryService } from './order-expiry.service';
import { OrderService } from '../../product/services/order.service';

/** 构造带 mock 依赖的 OrderExpiryService；两段查询按 source 分流返回 */
function createService(
  opts: {
    redeemOrders?: { id: string; orderNo: string; paySubMchid?: string | null }[];
    plainOrders?: { id: string; orderNo: string; paySubMchid?: string | null }[];
    queryError?: Error;
    queryResult?: { status: string; transactionId?: string };
  } = {},
) {
  const prisma: any = {
    order: {
      findMany: vi.fn(async (args: any) => {
        if (args.where.source === 'POINTS_REDEEM') return opts.redeemOrders ?? [];
        return opts.plainOrders ?? [];
      }),
    },
  };
  const wechatPayService: any = {
    queryOrder: vi.fn(async () => {
      if (opts.queryError) throw opts.queryError;
      return opts.queryResult;
    }),
  };
  const orderService: any = {
    cancelExpiredRedeemOrder: vi.fn(async () => ({})),
    cancelExpiredOrder: vi.fn(async () => ({})),
  };
  const service = new OrderExpiryService(
    prisma,
    wechatPayService,
    orderService as unknown as OrderService,
  );
  return { service, prisma, wechatPayService, orderService };
}

describe('OrderExpiryService.cancelExpiredOrders', () => {
  it('段② 查询条件：普通单按 KF_SESSION/MINIAPP 白名单查、5 分钟宽限', async () => {
    const { service, prisma } = createService();

    await service.cancelExpiredOrders();

    const plainCall = prisma.order.findMany.mock.calls.find(
      (c: any[]) => c[0].where.source !== 'POINTS_REDEEM',
    );
    expect(plainCall[0].where.source.in).toEqual(['KF_SESSION', 'MINIAPP', 'STORE']);
    expect(plainCall[0].where.status).toBe('PENDING');
    expect(plainCall[0].where.expireAt.lt.getTime()).toBeLessThan(Date.now());
    expect(plainCall[0].take).toBe(20);
  });

  // —— 段① 换购单（原 redeem-expiry 用例迁移，行为不变）——

  it('换购单 微信侧 NOTPAY → 关单', async () => {
    const { service, orderService } = createService({
      redeemOrders: [{ id: 'o1', orderNo: 'WS1' }],
      queryResult: { status: 'NOTPAY' },
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredRedeemOrder).toHaveBeenCalledWith('o1');
  });

  it('换购单 微信侧 CLOSED → 关单', async () => {
    const { service, orderService } = createService({
      redeemOrders: [{ id: 'o1', orderNo: 'WS1' }],
      queryResult: { status: 'CLOSED' },
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredRedeemOrder).toHaveBeenCalledWith('o1');
  });

  it('换购单 微信侧 SUCCESS（已付未入账）→ 跳过留给回调', async () => {
    const { service, orderService } = createService({
      redeemOrders: [{ id: 'o1', orderNo: 'WS1' }],
      queryResult: { status: 'SUCCESS', transactionId: 'wx_tx_1' },
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredRedeemOrder).not.toHaveBeenCalled();
  });

  it('换购单 查询返回「订单不存在」（从未成功 prepay）→ 安全关单', async () => {
    const { service, orderService } = createService({
      redeemOrders: [{ id: 'o1', orderNo: 'WS1' }],
      queryError: new Error('查询订单状态失败: 订单不存在'),
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredRedeemOrder).toHaveBeenCalledWith('o1');
  });

  it('换购单 支付未配置 → 直接关单', async () => {
    const { service, orderService } = createService({
      redeemOrders: [{ id: 'o1', orderNo: 'WS1' }],
      queryError: new Error(
        '微信支付未配置，请在管理后台「系统设置 → 平台参数 → 微信支付」完成配置',
      ),
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredRedeemOrder).toHaveBeenCalledWith('o1');
  });

  it('换购单 查询其他失败（网络等）→ 保守跳过', async () => {
    const { service, orderService } = createService({
      redeemOrders: [{ id: 'o1', orderNo: 'WS1' }],
      queryError: new Error('connect timeout'),
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredRedeemOrder).not.toHaveBeenCalled();
  });

  // —— 段② 普通 PENDING 单（KF_SESSION/MINIAPP，无预占）——

  it('普通单 微信侧 NOTPAY → 关单', async () => {
    const { service, orderService } = createService({
      plainOrders: [{ id: 'p1', orderNo: 'WS2' }],
      queryResult: { status: 'NOTPAY' },
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredOrder).toHaveBeenCalledWith('p1');
    expect(orderService.cancelExpiredRedeemOrder).not.toHaveBeenCalled();
  });

  it('普通单 微信侧 SUCCESS（已付未入账）→ 跳过留给回调', async () => {
    const { service, orderService } = createService({
      plainOrders: [{ id: 'p1', orderNo: 'WS2' }],
      queryResult: { status: 'SUCCESS', transactionId: 'wx_tx_2' },
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredOrder).not.toHaveBeenCalled();
  });

  it('查单优先透传订单 paySubMchid 快照（partner 模式历史收款方）', async () => {
    const { service, wechatPayService } = createService({
      redeemOrders: [{ id: 'o1', orderNo: 'WS1', paySubMchid: '1900000777' }],
      queryResult: { status: 'NOTPAY' },
    });

    await service.cancelExpiredOrders();

    expect(wechatPayService.queryOrder).toHaveBeenCalledWith('WS1', { subMchid: '1900000777' });
  });

  it('订单无 paySubMchid 快照时查单不传 subMchid（回落当前配置）', async () => {
    const { service, wechatPayService } = createService({
      plainOrders: [{ id: 'p1', orderNo: 'WS2', paySubMchid: null }],
      queryResult: { status: 'NOTPAY' },
    });

    await service.cancelExpiredOrders();

    expect(wechatPayService.queryOrder).toHaveBeenCalledWith('WS2', undefined);
  });

  it('普通单 查询返回「订单不存在」→ 安全关单', async () => {
    const { service, orderService } = createService({
      plainOrders: [{ id: 'p1', orderNo: 'WS2' }],
      queryError: new Error('查询订单状态失败: 订单不存在'),
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredOrder).toHaveBeenCalledWith('p1');
  });

  it('普通单 查询其他失败（网络等）→ 保守跳过', async () => {
    const { service, orderService } = createService({
      plainOrders: [{ id: 'p1', orderNo: 'WS2' }],
      queryError: new Error('connect timeout'),
    });

    await service.cancelExpiredOrders();

    expect(orderService.cancelExpiredOrder).not.toHaveBeenCalled();
  });
});
