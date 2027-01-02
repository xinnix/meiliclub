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
  const wechatService = {
    uploadShippingInfo: vi.fn(async () => 'ok'),
    getOrderShippingState: vi.fn(async () => 2),
    setMsgJumpPath: vi.fn(async () => undefined),
  };
  const service = new OrderService(
    prisma,
    orderNoService,
    pointsService as any,
    { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
    { applyGrowth: vi.fn(async () => undefined) } as any,
    copilotTaskService as any,
    wechatService as any,
    {
      scheduleUpdate: vi.fn(async () => ({ updated: true })),
    } as any,
    { emit: vi.fn(async () => null) } as any,
    null as any, // userReminder
    undefined as any, // settlement
    undefined as any, // profitSharingExecution
    {
      get: vi.fn((key: string) => (key === 'WX_PAY_SUB_MCH_ID' ? '1900000100' : undefined)),
    } as any,
  );
  return {
    service,
    order,
    prisma,
    orderNoService,
    pointsService,
    copilotTaskService,
    wechatService,
  };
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
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      { createRepurchaseForOrder: vi.fn(async () => undefined) } as any,
      { uploadShippingInfo: vi.fn(), getOrderShippingState: vi.fn() } as any,
      {
        scheduleUpdate: vi.fn(async () => ({ updated: true })),
      } as any,
      { emit: vi.fn(async () => null) } as any,
      null as any, // userReminder
    );

    const result = await service.markPaidByOrderNo('WS20260908AAAAAA', 'tx123');

    expect(result).toBe(paidOrder);
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.contact.update).not.toHaveBeenCalled();
    expect(pointsService.earnForOrder).not.toHaveBeenCalled();
  });

  it('PENDING 订单入账时透传 paySubMchid 空写补全快照', async () => {
    const pendingOrder = {
      id: 'o5',
      orderNo: 'WS20260910FFFFF1',
      status: 'PENDING',
      source: 'MINIAPP',
      contactId: null,
      sessionId: null,
      totalAmountFen: 100,
      paySubMchid: null,
    };
    const tx = {
      order: {
        findUnique: vi.fn(async () => pendingOrder),
        update: vi.fn(async (args: any) => ({ ...pendingOrder, ...args.data })),
      },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const { service } = createOrderService(undefined, tx);

    await service.markPaidByOrderNo('WS20260910FFFFF1', 'tx_sub', 100, '1900000100');

    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o5' },
        data: expect.objectContaining({
          status: 'PAID',
          paySubMchid: '1900000100',
        }),
      }),
    );
  });

  it('回调 paySubMchid 与订单已存快照不一致时拒绝入账（防串户）', async () => {
    const pendingOrder = {
      id: 'o6',
      orderNo: 'WS20260910FFFFF2',
      status: 'PENDING',
      source: 'MINIAPP',
      contactId: null,
      sessionId: null,
      totalAmountFen: 100,
      paySubMchid: '1900000100',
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

    await expect(
      service.markPaidByOrderNo('WS20260910FFFFF2', 'tx_sub', 100, '1900000999'),
    ).rejects.toThrow('Pay sub_mchid mismatch');
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('快照为空且回调为归属门店 Merchant 的 subMchid：放行并补写快照', async () => {
    const pendingOrder = {
      id: 'o8',
      orderNo: 'WS20260910FFFFF4',
      status: 'PENDING',
      source: 'MINIAPP',
      contactId: null,
      sessionId: null,
      totalAmountFen: 100,
      paySubMchid: null,
      attributionStoreId: 'store_1',
      storeExternalId: null,
    };
    const tx = {
      order: {
        findUnique: vi.fn(async () => pendingOrder),
        update: vi.fn(async (args: any) => ({ ...pendingOrder, ...args.data })),
      },
      store: {
        findUnique: vi.fn(async () => ({
          id: 'store_1',
          merchant: { subMchid: '1900000888', isDirectOperated: false },
        })),
      },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const { service } = createOrderService(undefined, tx);

    await service.markPaidByOrderNo('WS20260910FFFFF4', 'tx_sub', 100, '1900000888');

    expect(tx.store.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'store_1' } }),
    );
    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ paySubMchid: '1900000888' }),
      }),
    );
  });

  it('快照为空且回调既非品牌户也非归属门店商户号：拒绝入账', async () => {
    const pendingOrder = {
      id: 'o9',
      orderNo: 'WS20260910FFFFF5',
      status: 'PENDING',
      source: 'MINIAPP',
      contactId: null,
      sessionId: null,
      totalAmountFen: 100,
      paySubMchid: null,
      attributionStoreId: 'store_1',
      storeExternalId: null,
    };
    const tx = {
      order: {
        findUnique: vi.fn(async () => pendingOrder),
        update: vi.fn(),
      },
      store: {
        findUnique: vi.fn(async () => ({
          id: 'store_1',
          merchant: { subMchid: '1900000888', isDirectOperated: false },
        })),
      },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const { service } = createOrderService(undefined, tx);

    await expect(
      service.markPaidByOrderNo('WS20260910FFFFF5', 'tx_sub', 100, '1900000777'),
    ).rejects.toThrow('Pay sub_mchid mismatch');
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('订单已 PAID 且缺 paySubMchid 时幂等补写快照', async () => {
    const paidOrder = {
      id: 'o7',
      orderNo: 'WS20260910FFFFF3',
      status: 'PAID',
      source: 'MINIAPP',
      paySubMchid: null,
    };
    const tx = {
      order: {
        findUnique: vi.fn(async () => paidOrder),
        update: vi.fn(async (args: any) => ({ ...paidOrder, ...args.data })),
      },
      contact: { update: vi.fn() },
      conversationSession: { update: vi.fn() },
    };
    const { service } = createOrderService(undefined, tx);

    const result = await service.markPaidByOrderNo(
      'WS20260910FFFFF3',
      'tx_sub',
      undefined,
      '1900000100',
    );

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o7' },
      data: { paySubMchid: '1900000100' },
    });
    expect(result.paySubMchid).toBe('1900000100');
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
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      { createRepurchaseForOrder: vi.fn(async () => undefined) } as any,
      { uploadShippingInfo: vi.fn(), getOrderShippingState: vi.fn() } as any,
      {
        scheduleUpdate: vi.fn(async () => ({ updated: true })),
      } as any,
      { emit: vi.fn(async () => null) } as any,
      null as any, // userReminder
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
  function createShipPrisma(updatedOrder: any, findUniqueImpl?: (args: any) => Promise<any>) {
    return {
      order: {
        update: vi.fn(async () => updatedOrder),
        findUnique: vi.fn(findUniqueImpl ?? (async () => updatedOrder)),
      },
      $transaction: vi.fn(async (fn: any) => fn({ order: { findUnique: vi.fn() } })),
    } as any;
  }

  function createShipService(prisma: any, wechatService: any) {
    const copilotTaskService = { createRepurchaseForOrder: vi.fn(async () => undefined) };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      copilotTaskService as any,
      wechatService as any,
      {
        scheduleUpdate: vi.fn(async () => ({ updated: true })),
      } as any,
      { emit: vi.fn(async () => null) } as any,
      null as any, // userReminder
    );
    return { service, copilotTaskService };
  }

  const wechatMock = (uploadResult: any = 'ok', uploadError?: Error) => ({
    uploadShippingInfo: uploadError
      ? vi.fn(async () => {
          throw uploadError;
        })
      : vi.fn(async () => uploadResult),
    getOrderShippingState: vi.fn(async () => 2),
    setMsgJumpPath: vi.fn(async () => undefined),
  });

  it('发货置为 SHIPPED 并按订单排期复购跟进任务（带产品名）', async () => {
    const updated = {
      id: 'o1',
      orderNo: 'WS20260924AAAAAA',
      status: 'SHIPPED',
      source: 'MINIAPP',
      contactId: 'c1',
      totalAmountFen: 29900,
      product: { name: '修护精华' },
      items: [],
    };
    const prisma = createShipPrisma(updated);
    const { service, copilotTaskService } = createShipService(prisma, wechatMock());

    await service.shipOrder('o1', { shipCompany: '顺丰', shipNo: 'SF001' });

    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1' },
        data: expect.objectContaining({ status: 'SHIPPED', shipCompany: '顺丰' }),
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

  it('微信支付单发货后上报发货信息并落 wechatShippingUploadedAt', async () => {
    const updated = {
      id: 'o1',
      orderNo: 'WS20260924AAAAAA',
      status: 'SHIPPED',
      source: 'MINIAPP',
      contactId: null,
      totalAmountFen: 29900,
      quantity: 2,
      shippedAt: new Date('2026-10-07T06:00:00Z'),
      paidTransactionId: 'wx_tx_1',
      shipCompanyCode: 'ZTO',
      shipNo: 'ZTO001',
      addressSnapshot: { phone: '13812345678' },
      product: { name: '修护精华' },
      gift: null,
      user: { openid: 'oX-123' },
      items: [],
    };
    const prisma = createShipPrisma(updated);
    const wechat = wechatMock('ok');
    const { service } = createShipService(prisma, wechat);

    await service.shipOrder('o1', {
      shipCompany: '中通快递',
      shipCompanyCode: 'ZTO',
      shipNo: 'ZTO001',
    });

    expect(wechat.uploadShippingInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionId: 'wx_tx_1',
        openid: 'oX-123',
        trackingNo: 'ZTO001',
        expressCompany: 'ZTO',
        itemDesc: '修护精华×2',
        receiverContact: '138****5678',
      }),
    );
    // 上报成功：二次 update 写 uploadedAt 并清 error
    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1' },
        data: expect.objectContaining({
          wechatShippingUploadedAt: expect.any(Date),
          wechatShippingError: null,
        }),
      }),
    );
  });

  it('上报失败只落 wechatShippingError，不阻断发货', async () => {
    const updated = {
      id: 'o1',
      orderNo: 'WS20260924AAAAAA',
      status: 'SHIPPED',
      source: 'MINIAPP',
      contactId: null,
      quantity: 1,
      shippedAt: new Date(),
      paidTransactionId: 'wx_tx_1',
      shipCompanyCode: 'ZTO',
      shipNo: 'ZTO001',
      addressSnapshot: null,
      product: { name: '修护精华' },
      gift: null,
      user: { openid: 'oX-123' },
      items: [],
    };
    const prisma = createShipPrisma(updated);
    const wechat = wechatMock(undefined, new Error('invalid transaction_id'));
    const { service, copilotTaskService } = createShipService(prisma, wechat);

    await expect(
      service.shipOrder('o1', {
        shipCompany: '中通快递',
        shipCompanyCode: 'ZTO',
        shipNo: 'ZTO001',
      }),
    ).resolves.toBeDefined();

    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1' },
        data: expect.objectContaining({
          wechatShippingError: expect.stringContaining('invalid transaction_id'),
        }),
      }),
    );
    expect(copilotTaskService.createRepurchaseForOrder).toHaveBeenCalled();
  });

  it('积分兑换单（无 paidTransactionId）跳过微信上报', async () => {
    const updated = {
      id: 'o3',
      orderNo: 'WS20260924CCCCCC',
      status: 'SHIPPED',
      source: 'POINTS_REDEEM',
      contactId: null,
      quantity: 1,
      shippedAt: new Date(),
      paidTransactionId: null,
      shipCompanyCode: 'SF',
      shipNo: 'SF003',
      addressSnapshot: null,
      product: null,
      gift: { name: '定制礼盒' },
      user: { openid: 'oX-123' },
      items: [],
    };
    const prisma = createShipPrisma(updated);
    const wechat = wechatMock();
    const { service, copilotTaskService } = createShipService(prisma, wechat);

    await service.shipOrder('o3', { shipCompany: '顺丰', shipNo: 'SF003' });

    expect(wechat.uploadShippingInfo).not.toHaveBeenCalled();
    expect(wechat.setMsgJumpPath).not.toHaveBeenCalled();
    // 礼品单复购任务用礼品名
    expect(copilotTaskService.createRepurchaseForOrder).toHaveBeenCalledWith(
      expect.objectContaining({ productName: '定制礼盒' }),
    );
  });

  it('syncWechatShipping：已上报的单只复核 get_order，不重复 upload（保护唯一重发机会）', async () => {
    const shipped = {
      id: 'o1',
      orderNo: 'WS20260924AAAAAA',
      status: 'SHIPPED',
      paidTransactionId: 'wx_tx_1',
      wechatShippingUploadedAt: new Date(),
      shipCompanyCode: 'ZTO',
      shipNo: 'ZTO001',
    };
    const prisma = createShipPrisma(shipped);
    const wechat = wechatMock();
    wechat.getOrderShippingState = vi.fn(async () => 2); // 微信侧已发货
    const { service } = createShipService(prisma, wechat);

    await service.syncWechatShipping('o1');

    expect(wechat.getOrderShippingState).toHaveBeenCalledWith('wx_tx_1');
    expect(wechat.uploadShippingInfo).not.toHaveBeenCalled();
  });

  it('syncWechatShipping：未上报的单重新 upload', async () => {
    const shipped = {
      id: 'o1',
      orderNo: 'WS20260924AAAAAA',
      status: 'SHIPPED',
      quantity: 1,
      shippedAt: new Date(),
      paidTransactionId: 'wx_tx_1',
      wechatShippingUploadedAt: null,
      wechatShippingError: 'system busy',
      shipCompanyCode: 'ZTO',
      shipNo: 'ZTO001',
      addressSnapshot: null,
      product: { name: '修护精华' },
      gift: null,
      user: { openid: 'oX-123' },
      items: [],
    };
    const prisma = createShipPrisma(shipped);
    const wechat = wechatMock('ok');
    const { service } = createShipService(prisma, wechat);

    await service.syncWechatShipping('o1');

    expect(wechat.uploadShippingInfo).toHaveBeenCalledTimes(1);
  });
});

describe('OrderService.confirmReceipt', () => {
  function createConfirmPrisma(order: any, updatedOrder?: any) {
    return {
      order: {
        findFirst: vi.fn(async () => order),
        findUnique: vi.fn(async () => order),
        update: vi.fn(async () => updatedOrder ?? { ...order, status: 'COMPLETED' }),
      },
    } as any;
  }

  const shippedOrder = {
    id: 'o1',
    orderNo: 'WS20260924AAAAAA',
    status: 'SHIPPED',
    userId: 'u1',
    paidTransactionId: 'wx_tx_1',
  };

  function createConfirmService(prisma: any, wechatState: number | null) {
    const wechatService = {
      uploadShippingInfo: vi.fn(),
      getOrderShippingState: vi.fn(async () => wechatState),
      setMsgJumpPath: vi.fn(),
    };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      wechatService as any,
      {
        scheduleUpdate: vi.fn(async () => ({ updated: true })),
      } as any,
      { emit: vi.fn(async () => null) } as any,
      null as any, // userReminder
    );
    return { service, wechatService };
  }

  it('微信侧已确认收货（state=3）→ 落地 COMPLETED + confirmedAt', async () => {
    const prisma = createConfirmPrisma(shippedOrder);
    const { service, wechatService } = createConfirmService(prisma, 3);

    const result = await service.confirmReceipt('WS20260924AAAAAA', 'u1');

    expect(wechatService.getOrderShippingState).toHaveBeenCalledWith('wx_tx_1');
    expect(result.status).toBe('COMPLETED');
    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1' },
        data: expect.objectContaining({ status: 'COMPLETED', confirmedAt: expect.any(Date) }),
      }),
    );
  });

  it('微信侧未确认（state=2）→ 拒绝，保持 SHIPPED', async () => {
    const prisma = createConfirmPrisma(shippedOrder);
    const { service } = createConfirmService(prisma, 2);

    await expect(service.confirmReceipt('WS20260924AAAAAA', 'u1')).rejects.toThrow(
      '请先在微信确认收货弹窗中完成确认',
    );
    expect(prisma.order.update).not.toHaveBeenCalled();
  });

  it('无支付单号（积分兑换单）直接确认收货', async () => {
    const redeemOrder = { ...shippedOrder, paidTransactionId: null };
    const prisma = createConfirmPrisma(redeemOrder);
    const { service, wechatService } = createConfirmService(prisma, null);

    const result = await service.confirmReceipt('WS20260924AAAAAA', 'u1');

    expect(wechatService.getOrderShippingState).not.toHaveBeenCalled();
    expect(result.status).toBe('COMPLETED');
  });

  it('已 COMPLETED 的重复确认幂等返回', async () => {
    const completedOrder = { ...shippedOrder, status: 'COMPLETED' };
    const prisma = createConfirmPrisma(completedOrder);
    const { service } = createConfirmService(prisma, 4);

    const result = await service.confirmReceipt('WS20260924AAAAAA', 'u1');

    expect(result).toBe(completedOrder);
    expect(prisma.order.update).not.toHaveBeenCalled();
  });
});

describe('OrderService.createOrder / createMiniappOrder 多商品合单', () => {
  const PRODUCTS = [
    {
      id: 'p1',
      name: '水光精华',
      slug: 'shuiguang',
      priceFen: 29900,
      status: 'ACTIVE',
      deletedAt: null,
    },
    {
      id: 'p2',
      name: '修护面霜',
      slug: 'xiuhu',
      priceFen: 19900,
      status: 'ACTIVE',
      deletedAt: null,
    },
    {
      id: 'p3',
      name: '选品中样例',
      slug: 'draft-sku',
      priceFen: 9900,
      status: 'DRAFT',
      deletedAt: null,
    },
  ];

  function createMultiPrisma() {
    const tx = {
      order: { create: vi.fn(async ({ data }: any) => ({ id: 'o-new', ...data })) },
      orderItem: { createMany: vi.fn(async () => ({ count: 2 })) },
    };
    const prisma: any = {
      product: { findMany: vi.fn(async () => PRODUCTS) },
      address: {
        findFirst: vi.fn(async () => ({ id: 'addr1', receiver: '张三', phone: '13812345678' })),
      },
      order: {
        findUnique: vi.fn(async ({ where }: any) => ({
          id: 'o-new',
          orderNo: where.orderNo,
          items: [{ id: 'i1', product: { name: '水光精华' } }],
        })),
      },
      $transaction: vi.fn(async (fn: any) => fn(tx)),
    };
    return { prisma, tx };
  }

  function createService(prisma: any) {
    // stub 订单号服务：真实 OrderNoService.generate 的冲突检查 findUnique 会与
    // 本用例的建单回查 mock（恒返回订单）互相干扰
    const orderNoService = { generate: vi.fn(async () => 'WS20261011XXXXXX') } as any;
    return new OrderService(
      prisma,
      orderNoService,
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      {
        setMsgJumpPath: vi.fn(),
        uploadShippingInfo: vi.fn(),
        getOrderShippingState: vi.fn(),
      } as any,
      { scheduleUpdate: vi.fn() } as any,
      { emit: vi.fn(async () => null) } as any,
      null as any, // userReminder
    );
  }

  it('多商品建单：明细快照 + 金额求和 + 冗余字段写首商品 + quantity=总件数', async () => {
    const { prisma, tx } = createMultiPrisma();
    const service = createService(prisma);

    await service.createOrder({
      contactId: 'c1',
      items: [{ productId: 'shuiguang', quantity: 2 }, { productId: 'xiuhu' }],
      sessionId: 's1',
    });

    expect(tx.order.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'KF_SESSION',
        contactId: 'c1',
        productId: 'p1', // 冗余 = 首商品
        quantity: 3, // 总件数 = 2 + 1
        unitPriceFen: 29900,
        totalAmountFen: 29900 * 2 + 19900,
        status: 'PENDING',
      }),
    });
    expect(tx.orderItem.createMany).toHaveBeenCalledWith({
      data: [
        {
          orderId: 'o-new',
          productId: 'p1',
          quantity: 2,
          unitPriceFen: 29900,
          totalAmountFen: 59800,
          stockReserved: false,
        },
        {
          orderId: 'o-new',
          productId: 'p2',
          quantity: 1,
          unitPriceFen: 19900,
          totalAmountFen: 19900,
          stockReserved: false,
        },
      ],
    });
  });

  it('slug 与 id 混传且同商品重复 → 解析后合并数量', async () => {
    const { prisma, tx } = createMultiPrisma();
    const service = createService(prisma);

    await service.createOrder({
      contactId: 'c1',
      items: [
        { productId: 'shuiguang' }, // slug
        { productId: 'p1' }, // 同商品 id
      ],
    });

    expect(tx.orderItem.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ productId: 'p1', quantity: 2 })],
    });
  });

  it('未知名（slug/id 均未命中）→ throw 不落库', async () => {
    const { prisma, tx } = createMultiPrisma();
    const service = createService(prisma);

    await expect(
      service.createOrder({ contactId: 'c1', items: [{ productId: 'nope' }] }),
    ).rejects.toThrow('Product not found');
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('小程序下单含下架商品 → throw（requireActive）', async () => {
    const { prisma, tx } = createMultiPrisma();
    const service = createService(prisma);

    await expect(
      service.createMiniappOrder({
        userId: 'u1',
        items: [
          { productId: 'shuiguang' },
          { productId: 'draft-sku' }, // DRAFT
        ],
        addressId: 'addr1',
      }),
    ).rejects.toThrow('Product not found or not active');
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('小程序下单含仅展示分类商品（displayOnly）→ throw 且不落库', async () => {
    const { prisma, tx } = createMultiPrisma();
    prisma.product.findMany.mockResolvedValue([
      ...PRODUCTS,
      {
        id: 'p-store',
        name: '门店面霜',
        slug: 'store-cream',
        priceFen: 39900,
        status: 'ACTIVE',
        deletedAt: null,
        categoryRef: { displayOnly: true },
      },
    ]);
    const service = createService(prisma);

    await expect(
      service.createMiniappOrder({
        userId: 'u1',
        items: [{ productId: 'store-cream' }],
        addressId: 'addr1',
      }),
    ).rejects.toThrow('门店产品仅展示，暂不支持购买');
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('KF 建单含仅展示分类商品 → throw 且不落库', async () => {
    const { prisma, tx } = createMultiPrisma();
    prisma.product.findMany.mockResolvedValue([
      ...PRODUCTS,
      {
        id: 'p-store',
        name: '门店面霜',
        slug: 'store-cream',
        priceFen: 39900,
        status: 'ACTIVE',
        deletedAt: null,
        categoryRef: { displayOnly: true },
      },
    ]);
    const service = createService(prisma);

    await expect(
      service.createOrder({ contactId: 'c1', items: [{ productId: 'store-cream' }] }),
    ).rejects.toThrow('门店产品仅展示，暂不支持购买');
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('多商品发货：itemDesc 按明细拼接 + 复购任务名带件数概要', async () => {
    const updated = {
      id: 'o1',
      orderNo: 'WS20261011AAAAAA',
      status: 'SHIPPED',
      source: 'KF_SESSION',
      contactId: 'c1',
      totalAmountFen: 79700,
      quantity: 3,
      shippedAt: new Date(),
      paidTransactionId: 'wx_tx_9',
      shipCompanyCode: 'ZTO',
      shipNo: 'ZTO009',
      addressSnapshot: { phone: '13812345678' },
      product: { name: '水光精华' },
      gift: null,
      user: { openid: 'oX-123' },
      items: [
        { quantity: 2, product: { name: '水光精华' } },
        { quantity: 1, product: { name: '修护面霜' } },
      ],
    };
    const prisma = {
      order: {
        update: vi.fn(async () => updated),
        findUnique: vi.fn(async () => updated),
      },
      $transaction: vi.fn(async (fn: any) => fn({ order: { findUnique: vi.fn() } })),
    } as any;
    const wechat = {
      uploadShippingInfo: vi.fn(async () => 'ok'),
      getOrderShippingState: vi.fn(async () => 2),
      setMsgJumpPath: vi.fn(async () => undefined),
    };
    const copilotTaskService = { createRepurchaseForOrder: vi.fn(async () => undefined) };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      copilotTaskService as any,
      wechat as any,
      { scheduleUpdate: vi.fn() } as any,
      { emit: vi.fn(async () => null) } as any,
      null as any, // userReminder
    );

    await service.shipOrder('o1', {
      shipCompany: '中通',
      shipCompanyCode: 'ZTO',
      shipNo: 'ZTO009',
    });

    expect(wechat.uploadShippingInfo).toHaveBeenCalledWith(
      expect.objectContaining({ itemDesc: '水光精华×2，修护面霜×1' }),
    );
    expect(copilotTaskService.createRepurchaseForOrder).toHaveBeenCalledWith(
      expect.objectContaining({ productName: '水光精华 等2件商品' }),
    );
  });
});

describe('OrderService 积分换购编排', () => {
  /** 构造换购关单/退款回调所需的 tx mock */
  function createRedeemTx(order: Record<string, any>) {
    const tx: any = {
      order: {
        findUnique: vi.fn(async () => order),
        update: vi.fn(async () => ({ ...order, status: 'REFUNDED' })),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      // 兑换单无商品明细 → 商品库存回补为空操作（普通单现金商品库存回补另见库存闭环用例）
      orderItem: { findMany: vi.fn(async () => []) },
      product: { updateMany: vi.fn(async () => ({ count: 1 })) },
      gift: { updateMany: vi.fn(async () => ({ count: 1 })) },
      pointsLedger: { findFirst: vi.fn(), findUnique: vi.fn() },
      user: { update: vi.fn() },
      contact: { update: vi.fn() },
    };
    return tx;
  }

  function createServiceWithTx(tx: any) {
    const pointsService = { earnForOrder: vi.fn(), earn: vi.fn(), spend: vi.fn() };
    const eventService = { emit: vi.fn(async () => null) };
    const { service, prisma } = (() => {
      const order = { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() };
      const prisma: any = {
        order,
        $transaction: vi.fn(async (fn: any) => fn(tx)),
      };
      const svc = new OrderService(
        prisma,
        new OrderNoService(prisma as any),
        pointsService as any,
        { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
        { applyGrowth: vi.fn(async () => undefined) } as any,
        { createRepurchaseForOrder: vi.fn() } as any,
        {
          uploadShippingInfo: vi.fn(),
          getOrderShippingState: vi.fn(),
          setMsgJumpPath: vi.fn(),
        } as any,
        { scheduleUpdate: vi.fn() } as any,
        eventService as any,
        null as any, // userReminder
      );
      return { service: svc, prisma };
    })();
    return { service, prisma, pointsService, eventService };
  }

  it('cancelExpiredRedeemOrder：PENDING 换购单关单 + 回补库存与积分（幂等键）', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS1',
      source: 'POINTS_REDEEM',
      status: 'PENDING',
      giftId: 'g1',
      quantity: 1,
      metadata: { giftName: '试用装' },
    };
    const tx = createRedeemTx(order);
    tx.pointsLedger.findFirst.mockResolvedValue({ userId: 'u1', delta: -100 });
    tx.pointsLedger.findUnique.mockResolvedValue(null);
    const { service, pointsService } = createServiceWithTx(tx);

    await service.cancelExpiredRedeemOrder('o1');

    expect(tx.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', status: 'PENDING' },
        data: expect.objectContaining({ status: 'CANCELLED' }),
      }),
    );
    expect(tx.gift.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'g1' }, data: { stock: { increment: 1 } } }),
    );
    expect(pointsService.earn).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        userId: 'u1',
        delta: 100,
        idempotencyKey: 'ORDER_REDEEM_REFUND:o1',
        reasonCode: 'ORDER_REDEEM_REFUND',
      }),
    );
  });

  it('cancelExpiredRedeemOrder：非 PENDING/非兑换单直接放弃（并发回调已入账）', async () => {
    const tx = createRedeemTx({ id: 'o1', source: 'POINTS_REDEEM', status: 'PAID' });
    const { service } = createServiceWithTx(tx);

    const result = await service.cancelExpiredRedeemOrder('o1');

    expect(result).toBeNull();
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('cancelExpiredOrder：PENDING 普通单关单 + 事件打点（无明细即无库存回补）', async () => {
    const tx = createRedeemTx({
      id: 'o1',
      orderNo: 'WS1',
      source: 'MINIAPP',
      status: 'PENDING',
      metadata: null,
    });
    const { service, eventService } = createServiceWithTx(tx);

    const result = await service.cancelExpiredOrder('o1');

    expect(result).toMatchObject({ id: 'o1' });
    expect(tx.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', status: 'PENDING' },
        data: expect.objectContaining({
          status: 'CANCELLED',
          metadata: { cancelReason: '超时未支付，系统自动关闭' },
        }),
      }),
    );
    // 无商品明细：不碰 gift/pointsLedger，也无库存回补写入
    expect(tx.gift.updateMany).not.toHaveBeenCalled();
    expect(tx.pointsLedger.findFirst).not.toHaveBeenCalled();
    expect(tx.product.updateMany).not.toHaveBeenCalled();
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'trade.order_cancelled',
        dedupeKey: 'order-cancelled:o1',
      }),
    );
  });

  it('cancelExpiredOrder：非 PENDING 放弃（并发回调已入账）', async () => {
    const tx = createRedeemTx({ id: 'o1', source: 'MINIAPP', status: 'PAID' });
    const { service } = createServiceWithTx(tx);

    const result = await service.cancelExpiredOrder('o1');

    expect(result).toBeNull();
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('cancelExpiredOrder：兑换类 source 拒绝（白名单防误关）', async () => {
    const tx = createRedeemTx({ id: 'o1', source: 'POINTS_REDEEM', status: 'PENDING' });
    const { service } = createServiceWithTx(tx);

    const result = await service.cancelExpiredOrder('o1');

    expect(result).toBeNull();
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('handleRefundCallback：换购单退款成功回调补积分与库存', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS1',
      source: 'POINTS_REDEEM',
      status: 'REFUNDING',
      refundAmountFen: 990,
      giftId: 'g1',
      quantity: 1,
      contactId: null,
      userId: 'u1',
    };
    const tx = createRedeemTx(order);
    tx.pointsLedger.findFirst.mockResolvedValue({ userId: 'u1', delta: -100 });
    tx.pointsLedger.findUnique.mockResolvedValue(null);
    const { service, pointsService } = createServiceWithTx(tx);

    const updated = await service.handleRefundCallback('WS1');

    expect(updated.status).toBe('REFUNDED');
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1' },
        data: { totalPaidFen: { decrement: 990 } },
      }),
    );
    expect(tx.gift.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { stock: { increment: 1 } } }),
    );
    expect(pointsService.earn).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ delta: 100, idempotencyKey: 'ORDER_REDEEM_REFUND:o1' }),
    );
  });

  it('handleRefundCallback：普通单退款回调不触发换购补偿', async () => {
    const order = {
      id: 'o2',
      orderNo: 'WS2',
      source: 'MINIAPP',
      status: 'REFUNDING',
      refundAmountFen: 500,
      giftId: null,
      contactId: 'c1',
      userId: 'u1',
    };
    const tx = createRedeemTx(order);
    const { service } = createServiceWithTx(tx);

    await service.handleRefundCallback('WS2');

    expect(tx.gift.updateMany).not.toHaveBeenCalled();
    expect(tx.pointsLedger.findFirst).not.toHaveBeenCalled();
  });
});

describe('OrderService.handleRefundCallback 收款商户号核验', () => {
  function txWithOrder(order: any, store?: any) {
    return {
      order: {
        findUnique: vi.fn(async () => order),
        update: vi.fn(async (args: any) => ({ ...order, ...args.data })),
      },
      store: { findUnique: vi.fn(async () => store ?? null) },
      contact: { update: vi.fn() },
      user: { update: vi.fn() },
      orderItem: { findMany: vi.fn(async () => []) },
      product: { updateMany: vi.fn() },
    };
  }

  it('快照一致：放行', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS-R1',
      status: 'REFUNDED',
      source: 'MINIAPP',
      paySubMchid: '1900000888',
    };
    const tx = txWithOrder(order);
    const { service } = createOrderService(undefined, tx);

    const result = await service.handleRefundCallback('WS-R1', '1900000888');

    expect(result.status).toBe('REFUNDED');
  });

  it('快照不一致：拒绝并记错误日志', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS-R2',
      status: 'REFUNDING',
      source: 'MINIAPP',
      refundAmountFen: 100,
      paySubMchid: '1900000888',
    };
    const tx = txWithOrder(order);
    const { service } = createOrderService(undefined, tx);
    const errorSpy = vi.spyOn((service as any).logger, 'error').mockImplementation(() => {});

    await expect(service.handleRefundCallback('WS-R2', '1900000100')).rejects.toThrow(
      'Refund sub_mchid mismatch',
    );
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('退款回调收款商户号不符'));
  });

  it('快照为空：回调为品牌主商户号放行', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS-R3',
      status: 'REFUNDED',
      source: 'MINIAPP',
      paySubMchid: null,
      attributionStoreId: null,
    };
    const tx = txWithOrder(order);
    const { service } = createOrderService(undefined, tx);

    const result = await service.handleRefundCallback('WS-R3', '1900000100');

    expect(result.status).toBe('REFUNDED');
  });

  it('快照为空：回调为归属门店 Merchant 的 subMchid 放行', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS-R4',
      status: 'REFUNDED',
      source: 'MINIAPP',
      paySubMchid: null,
      attributionStoreId: 'store_1',
    };
    const tx = txWithOrder(order, {
      id: 'store_1',
      merchant: { subMchid: '1900000888', isDirectOperated: false },
    });
    const { service } = createOrderService(undefined, tx);

    const result = await service.handleRefundCallback('WS-R4', '1900000888');

    expect(result.status).toBe('REFUNDED');
  });

  it('快照为空：回调既非品牌户也非归属门店商户号拒绝', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS-R5',
      status: 'REFUNDING',
      source: 'MINIAPP',
      refundAmountFen: 100,
      paySubMchid: null,
      attributionStoreId: 'store_1',
    };
    const tx = txWithOrder(order, {
      id: 'store_1',
      merchant: { subMchid: '1900000888', isDirectOperated: false },
    });
    const { service } = createOrderService(undefined, tx);

    await expect(service.handleRefundCallback('WS-R5', '1900000777')).rejects.toThrow(
      'Refund sub_mchid mismatch',
    );
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('未传 subMchid（直连模式）：行为不变', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS-R6',
      status: 'REFUNDED',
      source: 'MINIAPP',
      paySubMchid: '1900000888',
    };
    const tx = txWithOrder(order);
    const { service } = createOrderService(undefined, tx);

    const result = await service.handleRefundCallback('WS-R6');

    expect(result.status).toBe('REFUNDED');
  });
});

describe('OrderService.createStoreOrder / confirmDelivery 门店单', () => {
  const PRODUCTS = [
    {
      id: 'p1',
      name: '水光精华',
      slug: 'shuiguang',
      priceFen: 29900,
      status: 'ACTIVE',
      deletedAt: null,
    },
    {
      id: 'p3',
      name: '选品中样例',
      slug: 'draft-sku',
      priceFen: 9900,
      status: 'DRAFT',
      deletedAt: null,
    },
  ];

  function createPosPrisma(store?: { id?: string; name?: string; status: string } | null) {
    const tx = {
      order: { create: vi.fn(async ({ data }: any) => ({ id: 'o-pos', ...data })) },
      orderItem: { createMany: vi.fn(async () => ({ count: 1 })) },
    };
    const prisma: any = {
      store: {
        findFirst: vi.fn(async () => store ?? { id: 'st1', name: '滨江店', status: 'ACTIVE' }),
      },
      product: {
        findMany: vi.fn(async () => PRODUCTS),
        findUnique: vi.fn(async () => ({ name: '水光精华' })),
      },
      order: {
        findUnique: vi.fn(async ({ where }: any) => ({
          id: 'o-pos',
          orderNo: where.orderNo,
          items: [{ id: 'i1', product: { name: '水光精华' } }],
        })),
        updateMany: vi.fn(async () => ({ count: 1 })),
        update: vi.fn(async () => null),
      },
      $transaction: vi.fn(async (fn: any) => fn(tx)),
    };
    return { prisma, tx };
  }

  function createPosService(prisma: any, overrides?: { userReminder?: any; wechat?: any }) {
    const orderNoService = { generate: vi.fn(async () => 'WS20261102XXXXXX') } as any;
    return new OrderService(
      prisma,
      orderNoService,
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      overrides?.wechat ??
        ({
          setMsgJumpPath: vi.fn(async () => undefined),
          uploadShippingInfo: vi.fn(async () => 'ok'),
          getOrderShippingState: vi.fn(async () => 1),
        } as any),
      { scheduleUpdate: vi.fn() } as any,
      { emit: vi.fn(async () => null) } as any,
      overrides?.userReminder ?? ({ deriveCompleted: vi.fn(async () => null) } as any),
    );
  }

  it('门店开单：source=STORE + 门店归属 + 无主无地址 + 明细快照 + 金额求和', async () => {
    const { prisma, tx } = createPosPrisma();
    const service = createPosService(prisma);

    await service.createStoreOrder({
      storeId: 'st1',
      items: [{ productId: 'shuiguang', quantity: 2 }],
      createdById: 'admin1',
      remark: '柜台 demo',
    });

    expect(tx.order.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: 'STORE',
        storeId: 'st1',
        createdById: 'admin1',
        productId: 'p1',
        quantity: 2,
        unitPriceFen: 29900,
        totalAmountFen: 59800,
        status: 'PENDING',
        metadata: { posRemark: '柜台 demo' },
      }),
    });
    // 门店单无主无地址：三个字段键位整体不存在（非 undefined 值）
    const createdData = tx.order.create.mock.calls[0][0].data;
    expect(createdData).not.toHaveProperty('contactId');
    expect(createdData).not.toHaveProperty('userId');
    expect(createdData).not.toHaveProperty('addressSnapshot');
    expect(tx.orderItem.createMany).toHaveBeenCalledWith({
      data: [
        {
          orderId: 'o-pos',
          productId: 'p1',
          quantity: 2,
          unitPriceFen: 29900,
          totalAmountFen: 59800,
          stockReserved: false,
        },
      ],
    });
    expect(prisma.order.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({ store: { select: { id: true, name: true } } }),
      }),
    );
  });

  it('停业门店拒绝开单', async () => {
    const { prisma } = createPosPrisma({ id: 'st1', name: '滨江店', status: 'INACTIVE' });
    const service = createPosService(prisma);

    await expect(
      service.createStoreOrder({
        storeId: 'st1',
        items: [{ productId: 'p1' }],
        createdById: 'admin1',
      }),
    ).rejects.toThrow('门店已停业');
  });

  it('下架商品拒绝开单（与小程序同口径 requireActive）', async () => {
    const { prisma } = createPosPrisma();
    const service = createPosService(prisma);

    await expect(
      service.createStoreOrder({
        storeId: 'st1',
        items: [{ productId: 'draft-sku' }],
        createdById: 'admin1',
      }),
    ).rejects.toThrow('Product not found or not active');
  });

  it('确认交付：PAID→COMPLETED CAS + 交付时间 + 服务动态 + 微信自提上报（logistics_type=4）', async () => {
    const { prisma } = createPosPrisma();
    const paidOrder = {
      id: 'o-pos',
      orderNo: 'WS20261102XXXXXX',
      status: 'PAID',
      source: 'STORE',
      storeId: 'st1',
      productId: 'p1',
      giftId: null,
      contactId: null,
      userId: 'u1',
      quantity: 2,
      shippedAt: null,
      paidTransactionId: 'wx_tx_1',
      shipCompanyCode: null,
      shipNo: null,
      addressSnapshot: null,
      user: { openid: 'oX1' },
      items: [{ quantity: 2, product: { name: '水光精华' } }],
    };
    prisma.order.findUnique.mockImplementation(async () => paidOrder);
    const wechat = {
      setMsgJumpPath: vi.fn(async () => undefined),
      uploadShippingInfo: vi.fn(async () => 'ok'),
      getOrderShippingState: vi.fn(async () => 1),
    };
    const userReminder = { deriveCompleted: vi.fn(async () => null) };
    const service2 = createPosService(prisma, {
      wechat: wechat as any,
      userReminder: userReminder as any,
    });

    const result = await service2.confirmDelivery('o-pos');

    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o-pos', status: 'PAID' },
      data: expect.objectContaining({ status: 'COMPLETED' }),
    });
    expect(userReminder.deriveCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', orderId: 'o-pos' }),
      expect.any(Date),
    );
    expect(wechat.uploadShippingInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionId: 'wx_tx_1',
        trackingNo: 'WS20261102XXXXXX',
        expressCompany: '门店自提',
        logisticsType: 4,
      }),
    );
    expect(prisma.order.update).toHaveBeenCalledWith({
      where: { id: 'o-pos' },
      data: expect.objectContaining({ wechatShippingError: null }),
    });
    expect(result.status).toBe('PAID'); // 回查 mock 返回原对象，状态推进由 updateMany 断言覆盖
  });

  it('确认交付幂等：已 COMPLETED 重入直接返回', async () => {
    const { prisma } = createPosPrisma();
    const service = createPosService(prisma);
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.order.findUnique.mockResolvedValue({
      id: 'o-pos',
      orderNo: 'WS20261102XXXXXX',
      status: 'COMPLETED',
      source: 'STORE',
    });

    const result = await service.confirmDelivery('o-pos');

    expect(result.status).toBe('COMPLETED');
    expect(prisma.order.updateMany).toHaveBeenCalledTimes(1);
  });

  it('非 PAID 状态拒绝确认交付', async () => {
    const { prisma } = createPosPrisma();
    const service = createPosService(prisma);
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.order.findUnique.mockResolvedValue({
      id: 'o-pos',
      orderNo: 'WS20261102XXXXXX',
      status: 'PENDING',
      source: 'STORE',
    });

    await expect(service.confirmDelivery('o-pos')).rejects.toThrow('无法确认交付');
  });
});

describe('OrderService.verifyRedeemOrder 0 元兑换单核销', () => {
  const baseOrder = {
    id: 'o-r1',
    orderNo: 'WS20261102RRRRRR',
    source: 'POINTS_REDEEM',
    status: 'PAID',
    totalAmountFen: 0,
    userId: 'u1',
    productId: null,
    giftId: 'g1',
  };

  function createVerifyPrisma() {
    return {
      order: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({ ...baseOrder, status: 'COMPLETED' })),
      },
      product: { findUnique: vi.fn(async () => null) },
      gift: { findUnique: vi.fn(async () => ({ name: '定制礼盒' })) },
    } as any;
  }

  function createVerifyService(prisma: any) {
    const userReminder = { deriveCompleted: vi.fn(async () => null) };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      {
        uploadShippingInfo: vi.fn(),
        getOrderShippingState: vi.fn(),
        setMsgJumpPath: vi.fn(),
      } as any,
      { scheduleUpdate: vi.fn() } as any,
      { emit: vi.fn(async () => null) } as any,
      userReminder as any,
    );
    return { service, userReminder };
  }

  it('核销成功：PAID 0 元兑换单 CAS → COMPLETED + confirmedAt + 服务动态', async () => {
    const prisma = createVerifyPrisma();
    const { service, userReminder } = createVerifyService(prisma);

    const result = await service.verifyRedeemOrder('WS20261102RRRRRR');

    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: {
        orderNo: 'WS20261102RRRRRR',
        source: { in: ['POINTS_REDEEM', 'COUPON_REDEEM'] },
        totalAmountFen: 0,
        status: { in: ['PAID', 'PENDING'] },
      },
      data: expect.objectContaining({ status: 'COMPLETED', confirmedAt: expect.any(Date) }),
    });
    expect(result.status).toBe('COMPLETED');
    expect(userReminder.deriveCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', orderId: 'o-r1' }),
      expect.any(Date),
    );
  });

  it('幂等重放：已 COMPLETED 重复核销返回成功且无副作用', async () => {
    const prisma = createVerifyPrisma();
    prisma.order.updateMany.mockResolvedValue({ count: 0 }); // CAS 未命中（已完成）
    prisma.order.findUnique.mockResolvedValue({ ...baseOrder, status: 'COMPLETED' });
    const { service, userReminder } = createVerifyService(prisma);

    const result = await service.verifyRedeemOrder('WS20261102RRRRRR');

    expect(result.status).toBe('COMPLETED');
    expect(userReminder.deriveCompleted).not.toHaveBeenCalled();
  });

  it('并发二次核销：后到方 CAS 未命中，按幂等返回成功', async () => {
    const prisma = createVerifyPrisma();
    const { service, userReminder } = createVerifyService(prisma);
    // 先到方 CAS 命中并读到 COMPLETED；后到方 CAS 未命中、读到已核销单
    prisma.order.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    await service.verifyRedeemOrder('WS20261102RRRRRR');
    const second = await service.verifyRedeemOrder('WS20261102RRRRRR');

    expect(second.status).toBe('COMPLETED');
    expect(userReminder.deriveCompleted).toHaveBeenCalledTimes(1); // 只派生一次
  });

  it('已取消（CANCELLED）拒绝核销', async () => {
    const prisma = createVerifyPrisma();
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.order.findUnique.mockResolvedValue({ ...baseOrder, status: 'CANCELLED' });
    const { service } = createVerifyService(prisma);

    await expect(service.verifyRedeemOrder('WS20261102RRRRRR')).rejects.toThrow('无法核销');
  });

  it('非目标来源（MINIAPP）拒绝核销', async () => {
    const prisma = createVerifyPrisma();
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.order.findUnique.mockResolvedValue({
      ...baseOrder,
      source: 'MINIAPP',
      totalAmountFen: 9900,
      status: 'PAID',
    });
    const { service } = createVerifyService(prisma);

    await expect(service.verifyRedeemOrder('WS20261102RRRRRR')).rejects.toThrow(
      '仅兑换卡/礼品订单支持核销',
    );
  });

  it('含现金换购单（totalAmountFen>0）拒绝 0 元核销', async () => {
    const prisma = createVerifyPrisma();
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.order.findUnique.mockResolvedValue({ ...baseOrder, totalAmountFen: 990 });
    const { service } = createVerifyService(prisma);

    await expect(service.verifyRedeemOrder('WS20261102RRRRRR')).rejects.toThrow('含现金');
  });

  it('已发货（SHIPPED）拒绝核销', async () => {
    const prisma = createVerifyPrisma();
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.order.findUnique.mockResolvedValue({ ...baseOrder, status: 'SHIPPED' });
    const { service } = createVerifyService(prisma);

    await expect(service.verifyRedeemOrder('WS20261102RRRRRR')).rejects.toThrow('无法核销');
  });
});

describe('OrderService 商品库存闭环（下单预扣 / 关单退款回补 / 流水）', () => {
  function createStockService(prisma: any) {
    const orderNoService = { generate: vi.fn(async () => 'WS20261201SSSSSS') } as any;
    return new OrderService(
      prisma,
      orderNoService,
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      {
        setMsgJumpPath: vi.fn(),
        uploadShippingInfo: vi.fn(),
        getOrderShippingState: vi.fn(),
      } as any,
      { scheduleUpdate: vi.fn() } as any,
      { emit: vi.fn(async () => null) } as any,
      null as any, // userReminder
    );
  }

  const STOCK_PRODUCTS = [
    {
      id: 'p1',
      name: '限量礼盒',
      slug: 'gift-box',
      priceFen: 29900,
      status: 'ACTIVE',
      stock: 5,
      deletedAt: null,
    },
    {
      id: 'p2',
      name: '不限量商品',
      slug: 'normal',
      priceFen: 19900,
      status: 'ACTIVE',
      stock: null,
      deletedAt: null,
    },
  ];

  it('建单预扣：条件扣减 + RESERVE 流水（before/after/orderId/orderNo）+ orderItem.stockReserved 标记', async () => {
    const tx = {
      product: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({ stock: 3 })), // 5 - 2 = 3
      },
      order: { create: vi.fn(async ({ data }: any) => ({ id: 'o1', ...data })) },
      orderItem: { createMany: vi.fn(async () => ({ count: 2 })) },
      productStockLog: { createMany: vi.fn(async () => ({ count: 1 })) },
    };
    const prisma: any = {
      product: { findMany: vi.fn(async () => STOCK_PRODUCTS) },
      order: { findUnique: vi.fn(async () => ({ id: 'o1', orderNo: 'WS', items: [] })) },
      $transaction: vi.fn(async (fn: any) => fn(tx)),
    };
    const service = createStockService(prisma);

    await service.createOrder({
      contactId: 'c1',
      items: [{ productId: 'gift-box', quantity: 2 }, { productId: 'normal' }],
    });

    // 仅 stock 非 null 的商品触发条件扣减；null 库存不限量不放 updateMany
    expect(tx.product.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
    expect(tx.order.create).toHaveBeenCalledTimes(1);

    // 订单明细：预扣成功的行 stockReserved=true；不限库存行 false
    const items = (tx.orderItem.createMany as any).mock.calls[0][0].data;
    expect(items.find((i: any) => i.productId === 'p1').stockReserved).toBe(true);
    expect(items.find((i: any) => i.productId === 'p2').stockReserved).toBe(false);

    // RESERVE 流水：delta=-2，before=5，after=3，关联订单
    expect(tx.productStockLog.createMany).toHaveBeenCalledTimes(1);
    expect(tx.productStockLog.createMany).toHaveBeenCalledWith({
      data: [
        {
          productId: 'p1',
          type: 'RESERVE',
          delta: -2,
          beforeStock: 5,
          afterStock: 3,
          orderId: 'o1',
          orderNo: 'WS20261201SSSSSS',
          reason: '下单预扣',
        },
      ],
    });
  });

  it('库存不足拒绝建单：预扣 CAS 未命中即抛错，订单与流水不落库', async () => {
    const tx = {
      product: {
        updateMany: vi.fn(async () => ({ count: 0 })),
        findUnique: vi.fn(async () => null),
      },
      order: { create: vi.fn(async ({ data }: any) => ({ id: 'o1', ...data })) },
      orderItem: { createMany: vi.fn(async () => ({ count: 1 })) },
      productStockLog: { createMany: vi.fn(async () => ({ count: 0 })) },
    };
    const prisma: any = {
      product: { findMany: vi.fn(async () => STOCK_PRODUCTS) },
      order: { findUnique: vi.fn(async () => null) },
      $transaction: vi.fn(async (fn: any) => fn(tx)),
    };
    const service = createStockService(prisma);

    await expect(
      service.createOrder({ contactId: 'c1', items: [{ productId: 'gift-box', quantity: 99 }] }),
    ).rejects.toThrow('库存不足');
    expect(tx.order.create).not.toHaveBeenCalled();
    expect(tx.productStockLog.createMany).not.toHaveBeenCalled();
  });

  it('超时关单回补：只回补 stockReserved=true 行，写 RESTORE 流水并置回 false', async () => {
    const tx = {
      order: {
        findUnique: vi.fn(async () => ({
          id: 'o1',
          orderNo: 'WS-C',
          status: 'PENDING',
          source: 'MINIAPP',
          metadata: null,
        })),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      orderItem: {
        findMany: vi.fn(async () => [{ id: 'oi1', productId: 'p1', quantity: 2 }]),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      product: {
        findUnique: vi.fn(async () => ({ stock: 3 })),
        update: vi.fn(async () => ({ stock: 5 })),
      },
      productStockLog: { create: vi.fn(async ({ data }: any) => ({ id: 'l1', ...data })) },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const service = createStockService(prisma);

    await service.cancelExpiredOrder('o1');

    expect(tx.orderItem.findMany).toHaveBeenCalledWith({
      where: { orderId: 'o1', stockReserved: true },
      select: { id: true, productId: true, quantity: true },
    });
    expect(tx.product.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { stock: { increment: 2 } },
      select: { stock: true },
    });
    expect(tx.productStockLog.create).toHaveBeenCalledWith({
      data: {
        productId: 'p1',
        type: 'RESTORE',
        delta: 2,
        beforeStock: 3,
        afterStock: 5,
        orderId: 'o1',
        orderNo: 'WS-C',
        reason: '超时关单回补',
      },
    });
    expect(tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'oi1', stockReserved: true },
      data: { stockReserved: false },
    });
  });

  it('回补时商品 stock=null：跳过加回、写 warn、清标记、不写 RESTORE 流水', async () => {
    const tx = {
      order: {
        findUnique: vi.fn(async () => ({
          id: 'o1',
          orderNo: 'WS-N',
          status: 'PENDING',
          source: 'MINIAPP',
          metadata: null,
        })),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      orderItem: {
        findMany: vi.fn(async () => [{ id: 'oi1', productId: 'p1', quantity: 2 }]),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      product: {
        findUnique: vi.fn(async () => ({ stock: null })),
        update: vi.fn(async () => ({ stock: 10 })),
      },
      productStockLog: { create: vi.fn() },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const service = createStockService(prisma);

    await service.cancelExpiredOrder('o1');

    expect(tx.product.update).not.toHaveBeenCalled();
    expect(tx.productStockLog.create).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'oi1', stockReserved: true },
      data: { stockReserved: false },
    });
  });

  it('幽灵回补回归：stock=null 下单（stockReserved=false）→ 改为 10 → 关单后仍为 10 且无 RESTORE 流水', async () => {
    // 模拟真实 DB：orderItem 的 stockReserved=false 不在 where 命中集
    const orderItems: {
      id: string;
      productId: string;
      quantity: number;
      stockReserved: boolean;
    }[] = [{ id: 'oi1', productId: 'p1', quantity: 1, stockReserved: false }];
    const tx = {
      order: {
        findUnique: vi.fn(async () => ({
          id: 'o1',
          orderNo: 'WS-G',
          status: 'PENDING',
          source: 'MINIAPP',
          metadata: null,
        })),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      orderItem: {
        findMany: vi.fn(async ({ where }: any) =>
          orderItems.filter((i) => (where.stockReserved === true ? i.stockReserved : true)),
        ),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      product: {
        findUnique: vi.fn(async () => ({ stock: 10 })),
        update: vi.fn(async ({ data }: any) => ({ stock: 10 + data.stock.increment })),
      },
      productStockLog: { create: vi.fn() },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const service = createStockService(prisma);

    await service.cancelExpiredOrder('o1');

    expect(tx.product.update).not.toHaveBeenCalled();
    expect(tx.productStockLog.create).not.toHaveBeenCalled();
  });

  it('重复调用回补幂等：第一次回补后置 stockReserved=false，第二次无命中不二次加回', async () => {
    let reserved = true;
    const tx = {
      order: {
        findUnique: vi.fn(async () => ({
          id: 'o1',
          orderNo: 'WS-I',
          status: 'PENDING',
          source: 'MINIAPP',
          metadata: null,
        })),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      orderItem: {
        findMany: vi.fn(async () =>
          reserved ? [{ id: 'oi1', productId: 'p1', quantity: 2 }] : [],
        ),
        updateMany: vi.fn(async () => {
          reserved = false;
          return { count: 1 };
        }),
      },
      product: {
        findUnique: vi.fn(async () => ({ stock: 3 })),
        update: vi.fn(async () => ({ stock: 5 })),
      },
      productStockLog: { create: vi.fn() },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const service = createStockService(prisma);

    await service.cancelExpiredOrder('o1');
    await service.cancelExpiredOrder('o1');

    expect(tx.product.update).toHaveBeenCalledTimes(1);
    expect(tx.productStockLog.create).toHaveBeenCalledTimes(1);
  });

  it('退款成功回补库存：REFUNDING → REFUNDED 后按 stockReserved 行加回并写 RESTORE 流水', async () => {
    const tx = {
      order: {
        findUnique: vi.fn(async () => ({
          id: 'o2',
          orderNo: 'WS-R',
          status: 'REFUNDING',
          source: 'MINIAPP',
          refundAmountFen: 29900,
          contactId: null,
          userId: null,
          giftId: null,
        })),
        update: vi.fn(async ({ data }: any) => ({ id: 'o2', status: 'REFUNDED', ...data })),
      },
      orderItem: {
        findMany: vi.fn(async () => [{ id: 'oi2', productId: 'p1', quantity: 1 }]),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      product: {
        findUnique: vi.fn(async () => ({ stock: 0 })),
        update: vi.fn(async () => ({ stock: 1 })),
      },
      productStockLog: { create: vi.fn(async ({ data }: any) => ({ id: 'l2', ...data })) },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const service = createStockService(prisma);

    await service.handleRefundCallback('WS-R');

    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'REFUNDED' }) }),
    );
    expect(tx.product.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { stock: { increment: 1 } },
      select: { stock: true },
    });
    expect(tx.productStockLog.create).toHaveBeenCalledWith({
      data: {
        productId: 'p1',
        type: 'RESTORE',
        delta: 1,
        beforeStock: 0,
        afterStock: 1,
        orderId: 'o2',
        orderNo: 'WS-R',
        reason: '退款回补',
      },
    });
    expect(tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'oi2', stockReserved: true },
      data: { stockReserved: false },
    });
  });
});

describe('OrderService 订单成交归属快照与分账预留字段', () => {
  const PRODUCTS = [
    {
      id: 'p1',
      name: '水光精华',
      slug: 'shuiguang',
      priceFen: 29900,
      status: 'ACTIVE',
      stock: null,
      deletedAt: null,
    },
  ];

  function createAttributionCtx(opts?: {
    binding?: any;
    contact?: { userId: string | null } | null;
    store?: any;
  }) {
    const createdOrders: any[] = [];
    const tx: any = {
      order: {
        create: vi.fn(async ({ data }: any) => {
          const row = { id: `o-${createdOrders.length + 1}`, ...data };
          createdOrders.push(row);
          return row;
        }),
      },
      orderItem: { createMany: vi.fn(async () => ({ count: 1 })) },
      channelBinding: {
        findFirst: vi.fn(async () => opts?.binding ?? null),
      },
      contact: {
        findUnique: vi.fn(async () => opts?.contact ?? null),
      },
    };
    const prisma: any = {
      product: { findMany: vi.fn(async () => PRODUCTS) },
      address: {
        findFirst: vi.fn(async () => ({
          id: 'addr1',
          receiver: '张三',
          phone: '13812345678',
          province: '广东省',
          city: '深圳市',
          district: '南山区',
          detail: '科技园 1 号',
        })),
      },
      store: {
        findFirst: vi.fn(async () => opts?.store ?? null),
      },
      order: {
        findUnique: vi.fn(async ({ where }: any) => {
          const hit = createdOrders.find((o) => o.orderNo === where.orderNo);
          return hit ? { ...hit, items: [{ id: 'i1', productId: 'p1', quantity: 1 }] } : null;
        }),
      },
      $transaction: vi.fn(async (fn: any) => fn(tx)),
    };
    let seq = 0;
    const orderNoService = {
      generate: vi.fn(async () => `WS2026121600000${++seq}`),
    } as any;
    const service = new OrderService(
      prisma,
      orderNoService,
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
      { applyGrowth: vi.fn(async () => undefined) } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      {
        setMsgJumpPath: vi.fn(),
        uploadShippingInfo: vi.fn(),
        getOrderShippingState: vi.fn(),
      } as any,
      { scheduleUpdate: vi.fn() } as any,
      { emit: vi.fn(async () => null) } as any,
      { deriveCompleted: vi.fn(async () => null) } as any,
    );
    return { service, prisma, tx, createdOrders };
  }

  it('createMiniappOrder：有 ACTIVE 绑定时冻结全部四字段且 profitSharable=false，不改 storeId，后续换绑不影响已落库订单', async () => {
    const bindingState = {
      current: {
        storeId: 'st_1',
        dealerExternalId: 2001,
        store: { id: 'st_1', externalId: 1001, dealer: { externalId: 2001 } },
        storeStaff: { externalId: 3001, isActive: true, storeId: 'st_1' },
      },
    };
    const { service, tx, createdOrders } = createAttributionCtx();
    tx.channelBinding.findFirst.mockImplementation(async () => bindingState.current);

    await service.createMiniappOrder({
      userId: 'u1',
      items: [{ productId: 'p1', quantity: 1 }],
      addressId: 'addr1',
    });

    const firstOrderData = tx.order.create.mock.calls[0][0].data;
    expect(firstOrderData).toMatchObject({
      source: 'MINIAPP',
      userId: 'u1',
      attributionStoreId: 'st_1',
      storeExternalId: 1001,
      dealerExternalId: 2001,
      beauticianExternalId: 3001,
      profitSharable: false,
    });
    // 绝不改写现有 Order.storeId 语义（MINIAPP 邮寄单 storeId 仍为 undefined）
    expect(firstOrderData.storeId).toBeUndefined();

    // 顾客后续换绑至新门店/经销商/美容师 → 新单冻结新归属，已落库首单快照保持冻结不变
    bindingState.current = {
      storeId: 'st_2',
      dealerExternalId: 2002,
      store: { id: 'st_2', externalId: 1002, dealer: { externalId: 2002 } },
      storeStaff: { externalId: 3002, isActive: true, storeId: 'st_2' },
    };
    await service.createMiniappOrder({
      userId: 'u1',
      items: [{ productId: 'p1', quantity: 1 }],
      addressId: 'addr1',
    });

    expect(createdOrders[0]).toMatchObject({
      attributionStoreId: 'st_1',
      storeExternalId: 1001,
      dealerExternalId: 2001,
      beauticianExternalId: 3001,
      profitSharable: false,
    });
    expect(createdOrders[1]).toMatchObject({
      attributionStoreId: 'st_2',
      storeExternalId: 1002,
      dealerExternalId: 2002,
      beauticianExternalId: 3002,
      profitSharable: false,
    });
  });

  it('createMiniappOrder：无 ACTIVE 绑定时四字段为 null 且 profitSharable=false', async () => {
    const { service, tx } = createAttributionCtx({ binding: null });

    await service.createMiniappOrder({
      userId: 'u_unbound',
      items: [{ productId: 'p1', quantity: 1 }],
      addressId: 'addr1',
    });

    const data = tx.order.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      source: 'MINIAPP',
      attributionStoreId: null,
      storeExternalId: null,
      dealerExternalId: null,
      beauticianExternalId: null,
      profitSharable: false,
    });
    expect(data.storeId).toBeUndefined();
  });

  it('createOrder（KF_SESSION）：未传 userId 但 Contact 已关联 User 时反查并冻结快照', async () => {
    const { service, tx } = createAttributionCtx({
      contact: { userId: 'u_from_contact' },
      binding: {
        storeId: 'st_kf',
        dealerExternalId: null,
        store: { id: 'st_kf', externalId: 1101, dealer: { externalId: 2101 } },
        storeStaff: { externalId: 3101, isActive: true, storeId: 'st_kf' },
      },
    });

    await service.createOrder({
      contactId: 'c_linked',
      items: [{ productId: 'p1', quantity: 1 }],
      sessionId: 'sess_1',
    });

    expect(tx.contact.findUnique).toHaveBeenCalledWith({
      where: { id: 'c_linked' },
      select: { userId: true },
    });
    expect(tx.channelBinding.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u_from_contact', status: 'ACTIVE' },
      }),
    );
    expect(tx.order.create.mock.calls[0][0].data).toMatchObject({
      source: 'KF_SESSION',
      contactId: 'c_linked',
      attributionStoreId: 'st_kf',
      storeExternalId: 1101,
      dealerExternalId: 2101,
      beauticianExternalId: 3101,
      profitSharable: false,
    });
  });

  it('createOrder（KF_SESSION）：优先使用显式传入的 data.userId，无需反查 Contact', async () => {
    const { service, tx } = createAttributionCtx({
      binding: {
        storeId: 'st_direct',
        dealerExternalId: 2201,
        store: { id: 'st_direct', externalId: 1201, dealer: { externalId: 2201 } },
        storeStaff: { externalId: 3201, isActive: true, storeId: 'st_direct' },
      },
    });

    await service.createOrder({
      contactId: 'c_1',
      userId: 'u_explicit',
      items: [{ productId: 'p1', quantity: 1 }],
    });

    expect(tx.contact.findUnique).not.toHaveBeenCalled();
    expect(tx.order.create.mock.calls[0][0].data).toMatchObject({
      attributionStoreId: 'st_direct',
      storeExternalId: 1201,
      dealerExternalId: 2201,
      beauticianExternalId: 3201,
      profitSharable: false,
    });
  });

  it('createOrder（KF_SESSION）：Contact 未关联 User 时四字段落 null 等 claimOrder 补写', async () => {
    const { service, tx } = createAttributionCtx({
      contact: { userId: null },
    });

    await service.createOrder({
      contactId: 'c_unlinked',
      items: [{ productId: 'p1', quantity: 1 }],
    });

    expect(tx.channelBinding.findFirst).not.toHaveBeenCalled();
    expect(tx.order.create.mock.calls[0][0].data).toMatchObject({
      source: 'KF_SESSION',
      attributionStoreId: null,
      storeExternalId: null,
      dealerExternalId: null,
      beauticianExternalId: null,
      profitSharable: false,
    });
  });

  it('createStoreOrder（STORE）：从 Store + Dealer 冻结门店与经销商快照，美容师留 null，保留 storeId', async () => {
    const { service, tx } = createAttributionCtx({
      store: {
        id: 'st_pos_1',
        name: '旗舰店',
        status: 'ACTIVE',
        externalId: 1301,
        dealer: { externalId: 2301 },
      },
    });

    await service.createStoreOrder({
      storeId: 'st_pos_1',
      items: [{ productId: 'p1', quantity: 2 }],
      createdById: 'admin_1',
    });

    expect(tx.order.create.mock.calls[0][0].data).toMatchObject({
      source: 'STORE',
      storeId: 'st_pos_1',
      attributionStoreId: 'st_pos_1',
      storeExternalId: 1301,
      dealerExternalId: 2301,
      beauticianExternalId: null,
      profitSharable: false,
    });
  });
});

describe('OrderService 下单分享归属继承与 syncFromWechatIfNeeded 完单事件', () => {
  it('createMiniappOrder：事务内先按 ReferralRelation 继承归属，再冻结本单四字段快照', async () => {
    const callOrder: string[] = [];
    let currentBinding: any = null;
    const tx: any = {
      product: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({ stock: 10 })),
      },
      productStockLog: { createMany: vi.fn(async () => ({ count: 1 })) },
      referralRelation: {
        findUnique: vi.fn(async () => ({ referrerId: 'u_referrer' })),
      },
      user: { findFirst: vi.fn(async () => null) },
      channelBinding: {
        findFirst: vi.fn(async () => {
          callOrder.push('snapshot');
          return currentBinding;
        }),
      },
      order: {
        create: vi.fn(async (args: any) => ({ id: 'ord_1', ...args.data })),
      },
      orderItem: { createMany: vi.fn(async () => ({ count: 1 })) },
    };
    const channelBindingService: any = {
      inheritFromReferrer: vi.fn(async () => {
        callOrder.push('inherit');
        // 模拟事务内写入后，随后的 resolveOrderAttributionSnapshot 可立即读到
        currentBinding = {
          storeId: 'store_a',
          dealerExternalId: 2001,
          store: { id: 'store_a', externalId: 1001, dealer: { externalId: 2001 } },
          storeStaff: { externalId: 3001, isActive: true, storeId: 'store_a' },
        };
        return { inherited: true, bindingId: 'b_new', storeId: 'store_a', storeStaffId: 'st_a' };
      }),
    };
    const prisma: any = {
      product: {
        findMany: vi.fn(async () => [
          {
            id: 'p1',
            name: '精华',
            slug: 'essence',
            priceFen: 19900,
            status: 'ACTIVE',
            stock: null,
            deletedAt: null,
          },
        ]),
      },
      address: {
        findFirst: vi.fn(async () => ({
          id: 'addr1',
          receiver: '张三',
          phone: '13800138000',
          province: '浙江省',
          city: '杭州市',
          district: '滨江区',
          detail: '某路 1 号',
        })),
      },
      order: {
        findUnique: vi.fn(async (args: any) =>
          args?.include
            ? {
                id: 'ord_1',
                orderNo: args.where.orderNo,
                totalAmountFen: 19900,
                contactId: null,
                userId: 'u_buyer',
                source: 'MINIAPP',
                items: [],
              }
            : null,
        ),
      },
      $transaction: vi.fn(async (fn: any) => fn(tx)),
    };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn() } as any,
      { applyGrowth: vi.fn() } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      { uploadShippingInfo: vi.fn(), getOrderShippingState: vi.fn() } as any,
      { scheduleUpdate: vi.fn() } as any,
      { emit: vi.fn(async () => null) } as any,
      { deriveCompleted: vi.fn(), deriveShipped: vi.fn() } as any,
      undefined,
      undefined,
      undefined,
      channelBindingService,
    );

    await service.createMiniappOrder({
      userId: 'u_buyer',
      items: [{ productId: 'p1', quantity: 1 }],
      addressId: 'addr1',
    });

    expect(callOrder).toEqual(['inherit', 'snapshot']);
    expect(channelBindingService.inheritFromReferrer).toHaveBeenCalledWith(tx, {
      userId: 'u_buyer',
      referrerId: 'u_referrer',
    });
    expect(tx.order.create.mock.calls[0][0].data).toMatchObject({
      attributionStoreId: 'store_a',
      storeExternalId: 1001,
      dealerExternalId: 2001,
      beauticianExternalId: 3001,
    });
  });

  it('createMiniappOrder：老客无 ReferralRelation 时按入参 referralCode 兜底继承归属，继承异常不阻断建单', async () => {
    const tx: any = {
      referralRelation: { findUnique: vi.fn(async () => null) },
      user: { findFirst: vi.fn(async () => ({ id: 'u_referrer_old' })) },
      channelBinding: { findFirst: vi.fn(async () => null) },
      order: { create: vi.fn(async (args: any) => ({ id: 'ord_2', ...args.data })) },
      orderItem: { createMany: vi.fn(async () => ({ count: 1 })) },
    };
    const channelBindingService: any = {
      inheritFromReferrer: vi.fn(async () => {
        throw new Error('non-fatal inherit error');
      }),
    };
    const prisma: any = {
      product: {
        findMany: vi.fn(async () => [
          {
            id: 'p1',
            name: '精华',
            slug: 'essence',
            priceFen: 19900,
            status: 'ACTIVE',
            stock: null,
            deletedAt: null,
          },
        ]),
      },
      address: {
        findFirst: vi.fn(async () => ({
          id: 'addr1',
          receiver: '李四',
          phone: '13900139000',
          province: '浙江省',
          city: '杭州市',
          district: '西湖区',
          detail: '某路 2 号',
        })),
      },
      order: {
        findUnique: vi.fn(async (args: any) =>
          args?.include
            ? {
                id: 'ord_2',
                orderNo: args.where.orderNo,
                totalAmountFen: 19900,
                contactId: null,
                userId: 'u_old_buyer',
                source: 'MINIAPP',
                items: [],
              }
            : null,
        ),
      },
      $transaction: vi.fn(async (fn: any) => fn(tx)),
    };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn() } as any,
      { applyGrowth: vi.fn() } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      { uploadShippingInfo: vi.fn(), getOrderShippingState: vi.fn() } as any,
      { scheduleUpdate: vi.fn() } as any,
      { emit: vi.fn(async () => null) } as any,
      { deriveCompleted: vi.fn(), deriveShipped: vi.fn() } as any,
      undefined,
      undefined,
      undefined,
      channelBindingService,
    );

    const created = await service.createMiniappOrder({
      userId: 'u_old_buyer',
      items: [{ productId: 'p1', quantity: 1 }],
      addressId: 'addr1',
      referralCode: 'abcd2345',
    });

    expect(created).toBeTruthy();
    expect(tx.user.findFirst).toHaveBeenCalledWith({
      where: { referralCode: 'ABCD2345', deletedAt: null },
      select: { id: true },
    });
    expect(channelBindingService.inheritFromReferrer).toHaveBeenCalledWith(tx, {
      userId: 'u_old_buyer',
      referrerId: 'u_referrer_old',
    });
  });

  it('syncFromWechatIfNeeded：微信侧确认收货推进 COMPLETED 时补发 trade.order_completed（幂等 dedupeKey）', async () => {
    const emit = vi.fn(async () => null);
    const shippedOrder = {
      id: 'ord_sync_1',
      orderNo: 'WS202612299999',
      status: 'SHIPPED',
      source: 'MINIAPP',
      paidTransactionId: 'wx_tx_1',
      totalAmountFen: 29900,
      userId: 'u1',
      contactId: null,
      productId: null,
      giftId: null,
    };
    const completedOrder = {
      ...shippedOrder,
      status: 'COMPLETED',
      confirmedAt: new Date('2026-12-29T08:00:00Z'),
    };
    const prisma: any = {
      order: {
        findUnique: vi.fn(async () => shippedOrder),
        update: vi.fn(async () => completedOrder),
      },
    };
    const service = new OrderService(
      prisma,
      new OrderNoService(prisma),
      { earnForOrder: vi.fn() } as any,
      { refundStaffRedeemPoints: vi.fn() } as any,
      { applyGrowth: vi.fn() } as any,
      { createRepurchaseForOrder: vi.fn() } as any,
      {
        uploadShippingInfo: vi.fn(),
        getOrderShippingState: vi.fn(async () => 4),
      } as any,
      { scheduleUpdate: vi.fn() } as any,
      { emit } as any,
      { deriveCompleted: vi.fn(async () => undefined) } as any,
    );

    const res = await service.syncFromWechatIfNeeded('ord_sync_1');

    expect(res?.status).toBe('COMPLETED');
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'trade.order_completed',
        userId: 'u1',
        dedupeKey: 'order-completed:ord_sync_1',
        payload: expect.objectContaining({
          orderId: 'ord_sync_1',
          orderNo: 'WS202612299999',
          amountFen: 29900,
        }),
      }),
    );
  });
});
