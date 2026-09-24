import { describe, expect, it, vi, beforeEach } from 'vitest';
import { OrderService } from './order.service';
import { OrderNoService } from '../../../common/order-no.service';

/**
 * 构造带 mock 依赖的 OrderService。
 * pointsService.earnForOrder 默认 mock（发分编排详见 points.service.spec）。
 * $transaction 直接执行传入的事务函数（tx 可注入）。
 */
function createOrderService(findUniqueImpl?: (args: any) => Promise<any>, tx?: any) {
  const order = {
    findUnique: vi.fn(findUniqueImpl ?? (async () => null)),
  };
  const prisma: any = {
    order,
    $transaction: vi.fn(async (fn: any) => fn(tx ?? { order })),
  };
  const orderNoService = new OrderNoService(prisma as any);
  const pointsService = { earnForOrder: vi.fn(async () => null) };
  const copilotTaskService = { createRepurchaseForOrder: vi.fn(async () => undefined) };
  const service = new OrderService(
    prisma,
    orderNoService,
    pointsService as any,
    copilotTaskService as any,
  );
  return { service, order, prisma, orderNoService, pointsService, copilotTaskService };
}

describe('OrderNoService.generate', () => {
  let service: OrderNoService;

  beforeEach(() => {
    ({ orderNoService: service } = createOrderService());
  });

  it('生成 WS + yyyyMMdd + 6 位随机字符的订单号', async () => {
    const orderNo = await service.generate();

    expect(orderNo).toMatch(/^WS\d{8}[A-HJ-NP-Z2-9]{6}$/);
  });

  it('并发批量生成 50 个订单号无重复', async () => {
    const orderNos = await Promise.all(Array.from({ length: 50 }, () => service.generate()));

    expect(new Set(orderNos).size).toBe(50);
  });

  it('唯一冲突时重试，重试成功后返回', async () => {
    let calls = 0;
    const { orderNoService: conflictService } = createOrderService(async () => {
      calls++;
      // 前两次返回已存在的订单号（冲突），第三次放行
      return calls <= 2 ? { id: 'existing' } : null;
    });

    const orderNo = await conflictService.generate();

    expect(orderNo).toMatch(/^WS\d{8}/);
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it('连续冲突超过重试上限则抛错', async () => {
    const { orderNoService: alwaysConflict } = createOrderService(async () => ({ id: 'existing' }));

    await expect(alwaysConflict.generate()).rejects.toThrow('订单号生成冲突');
  });
});

describe('OrderService.markPaidByOrderNo', () => {
  it('重复回调（订单已 PAID）幂等返回，不重复更新', async () => {
    const paidOrder = { id: 'o1', orderNo: 'WS20260908AAAAAA', status: 'PAID', source: 'MINIAPP' };
    const tx = {
      order: { findUnique: vi.fn(async () => paidOrder), update: vi.fn() },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const pointsService = { earnForOrder: vi.fn(async () => null) };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      pointsService as any,
      { createRepurchaseForOrder: vi.fn(async () => undefined) } as any,
    );

    const result = await service.markPaidByOrderNo('WS20260908AAAAAA', 'tx123');

    expect(result).toBe(paidOrder);
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.contact.update).not.toHaveBeenCalled();
    expect(pointsService.earnForOrder).not.toHaveBeenCalled();
  });

  it('PENDING 订单支付成功后同步 Contact/Session 状态并发积分', async () => {
    const pendingOrder = {
      id: 'o1',
      orderNo: 'WS20260908BBBBBB',
      status: 'PENDING',
      source: 'MINIAPP',
      contactId: 'c1',
      sessionId: 's1',
      totalAmountFen: 9900,
    };
    const updated = { ...pendingOrder, status: 'PAID' };
    const tx = {
      order: {
        findUnique: vi.fn(async () => pendingOrder),
        update: vi.fn(async () => updated),
      },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const { service, pointsService } = createOrderService(undefined, tx);

    const result = await service.markPaidByOrderNo('WS20260908BBBBBB', 'tx456');

    expect(result.status).toBe('PAID');
    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1' },
        data: expect.objectContaining({ status: 'PAID', paidTransactionId: 'tx456' }),
      }),
    );
    expect(tx.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'c1' },
        data: expect.objectContaining({ status: 'CONVERTED' }),
      }),
    );
    expect(tx.conversationSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 's1' },
        data: { state: 'CONVERTED' },
      }),
    );
    // 事务内发分（tx + 订单原值）
    expect(pointsService.earnForOrder).toHaveBeenCalledTimes(1);
    const [txArg, orderArg] = (pointsService.earnForOrder as any).mock.calls[0];
    expect(txArg).toBe(tx);
    expect(orderArg).toMatchObject({ id: 'o1', totalAmountFen: 9900 });
  });

  it('积分兑换单（POINTS_REDEEM）不发分', async () => {
    const redeemOrder = {
      id: 'o4',
      orderNo: 'WS20260909EEEEEE',
      status: 'PENDING',
      source: 'POINTS_REDEEM',
      contactId: null,
      sessionId: null,
      totalAmountFen: 0,
    };
    const tx = {
      order: {
        findUnique: vi.fn(async () => redeemOrder),
        update: vi.fn(async () => ({ ...redeemOrder, status: 'PAID' })),
      },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const pointsService = { earnForOrder: vi.fn(async () => null) };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      pointsService as any,
      { createRepurchaseForOrder: vi.fn(async () => undefined) } as any,
    );

    await service.markPaidByOrderNo('WS20260909EEEEEE', 'tx000');

    expect(pointsService.earnForOrder).not.toHaveBeenCalled();
  });

  it('无关联 Contact/Session 的小程序订单仅更新订单本身（发分逻辑由 PointsService 处理）', async () => {
    const pendingOrder = {
      id: 'o2',
      orderNo: 'WS20260908CCCCCC',
      status: 'PENDING',
      source: 'MINIAPP',
      contactId: null,
      sessionId: null,
      totalAmountFen: 100,
    };
    const tx = {
      order: {
        findUnique: vi.fn(async () => pendingOrder),
        update: vi.fn(async () => ({ ...pendingOrder, status: 'PAID' })),
      },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const { service } = createOrderService(undefined, tx);

    await service.markPaidByOrderNo('WS20260908CCCCCC', 'tx789');

    expect(tx.contact.update).not.toHaveBeenCalled();
    expect(tx.conversationSession.update).not.toHaveBeenCalled();
  });

  it('回调金额与订单不符时拒绝入账', async () => {
    const pendingOrder = {
      id: 'o3',
      orderNo: 'WS20260909DDDDDD',
      status: 'PENDING',
      source: 'MINIAPP',
      contactId: null,
      sessionId: null,
      totalAmountFen: 9900,
    };
    const tx = {
      order: {
        findUnique: vi.fn(async () => pendingOrder),
        update: vi.fn(),
      },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const { service } = createOrderService(undefined, tx);

    await expect(service.markPaidByOrderNo('WS20260909DDDDDD', 'tx000', 100)).rejects.toThrow(
      'Amount mismatch',
    );
  });
});

describe('OrderService.shipOrder', () => {
  function createShipPrisma(updatedOrder: any) {
    return {
      order: { update: vi.fn(async () => updatedOrder) },
      $transaction: vi.fn(async (fn: any) => fn({ order: { findUnique: vi.fn() } })),
    } as any;
  }

  it('发货履约后按订单排期复购跟进任务（带产品名）', async () => {
    const updated = {
      id: 'o1',
      orderNo: 'WS20260924AAAAAA',
      status: 'COMPLETED',
      source: 'MINIAPP',
      contactId: 'c1',
      totalAmountFen: 29900,
      product: { name: '修护精华' },
    };
    const prisma = createShipPrisma(updated);
    const copilotTaskService = { createRepurchaseForOrder: vi.fn(async () => undefined) };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      copilotTaskService as any,
    );

    await service.shipOrder('o1', { shipCompany: '顺丰', shipNo: 'SF001' });

    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1' },
        data: expect.objectContaining({ status: 'COMPLETED', shipCompany: '顺丰' }),
      }),
    );
    expect(copilotTaskService.createRepurchaseForOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'o1',
        contactId: 'c1',
        productName: '修护精华',
      }),
    );
  });

  it('无 Contact 的小程序单照常发货，任务钩子收到空 contactId（由 TaskService 决定跳过）', async () => {
    const updated = {
      id: 'o2',
      orderNo: 'WS20260924BBBBBB',
      status: 'COMPLETED',
      source: 'MINIAPP',
      contactId: null,
      totalAmountFen: 100,
      product: null,
    };
    const prisma = createShipPrisma(updated);
    const copilotTaskService = { createRepurchaseForOrder: vi.fn(async () => undefined) };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      copilotTaskService as any,
    );

    await service.shipOrder('o2', { shipCompany: '顺丰', shipNo: 'SF002' });

    expect(copilotTaskService.createRepurchaseForOrder).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o2', contactId: null, productName: undefined }),
    );
  });
});
