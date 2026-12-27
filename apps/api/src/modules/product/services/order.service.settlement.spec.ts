import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderService } from './order.service';
import { OrderNoService } from '../../../common/order-no.service';

/**
 * 第 2 步批 2A 触发点接线：订单进入 COMPLETED 的各路径旁路幂等落分账流水，
 * 以及全额退款作废；记账失败不影响订单完成/退款主流程。
 */
function createService(prisma: any, settlement: any) {
  const orderNoService = new OrderNoService(prisma);
  return new OrderService(
    prisma,
    orderNoService,
    { earnForOrder: vi.fn(async () => null) } as any,
    { refundStaffRedeemPoints: vi.fn(async () => undefined) } as any,
    { applyGrowth: vi.fn(async () => undefined) } as any,
    { createRepurchaseForOrder: vi.fn(async () => undefined) } as any,
    {
      getOrderShippingState: vi.fn(async () => 3),
      uploadShippingInfo: vi.fn(async () => 'ok'),
      setMsgJumpPath: vi.fn(async () => undefined),
    } as any,
    { scheduleUpdate: vi.fn(async () => ({ updated: true })) } as any,
    { emit: vi.fn(async () => null) } as any,
    { deriveCompleted: vi.fn(async () => null) } as any,
    settlement as any,
  );
}

describe('OrderService 分账触发点接线', () => {
  let settlement: {
    recordForOrderSafe: ReturnType<typeof vi.fn>;
    voidForOrderFullRefundInTx: ReturnType<typeof vi.fn>;
  };
  beforeEach(() => {
    settlement = {
      recordForOrderSafe: vi.fn(async () => ({ recorded: true, ledger: { id: 'l1' } })),
      voidForOrderFullRefundInTx: vi.fn(async () => 'VOID'),
    };
  });

  it('confirmReceipt（确认收货）→ COMPLETED 后幂等落账', async () => {
    const order = {
      id: 'o1',
      orderNo: 'WS20261216AAAAAA',
      status: 'SHIPPED',
      userId: 'u1',
      paidTransactionId: null,
      productId: null,
      giftId: null,
    };
    const prisma: any = {
      order: {
        findFirst: vi.fn(async () => order),
        update: vi.fn(async () => ({ ...order, status: 'COMPLETED' })),
      },
      product: { findUnique: vi.fn(async () => null) },
      gift: { findUnique: vi.fn(async () => null) },
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
    };
    const service = createService(prisma, settlement);
    const result = await service.confirmReceipt('WS20261216AAAAAA', 'u1');
    expect(result.status).toBe('COMPLETED');
    expect(settlement.recordForOrderSafe).toHaveBeenCalledWith('o1', 'confirmReceipt');
  });

  it('confirmReceipt 幂等重入：已 COMPLETED 订单仍补记分账流水（首次记账失败可自愈）', async () => {
    const order = {
      id: 'o8',
      orderNo: 'WS20261216HHHHHH',
      status: 'COMPLETED',
      userId: 'u1',
      paidTransactionId: null,
      productId: null,
      giftId: null,
    };
    const prisma: any = {
      order: {
        findFirst: vi.fn(async () => order),
        update: vi.fn(),
      },
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
    };
    const service = createService(prisma, settlement);
    const result = await service.confirmReceipt('WS20261216HHHHHH', 'u1');
    expect(result.status).toBe('COMPLETED');
    expect(prisma.order.update).not.toHaveBeenCalled();
    expect(settlement.recordForOrderSafe).toHaveBeenCalledWith('o8', 'confirmReceipt');
  });

  it('confirmDelivery（门店交付确认）→ COMPLETED 后落账', async () => {
    const order = {
      id: 'o2',
      orderNo: 'WS20261216BBBBBB',
      status: 'PAID',
      userId: null,
      paidTransactionId: null,
      productId: null,
      giftId: null,
      items: [],
    };
    const prisma: any = {
      order: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({ ...order, status: 'COMPLETED' })),
        update: vi.fn(async () => null),
      },
      product: { findUnique: vi.fn(async () => null) },
      gift: { findUnique: vi.fn(async () => null) },
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
    };
    const service = createService(prisma, settlement);
    await service.confirmDelivery('o2');
    expect(settlement.recordForOrderSafe).toHaveBeenCalledWith('o2', 'confirmDelivery');
  });

  it('verifyRedeemOrder（0 元兑换单核销）→ COMPLETED 后落账', async () => {
    const prisma: any = {
      order: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({
          id: 'o3',
          orderNo: 'WS20261216CCCCCC',
          status: 'COMPLETED',
          source: 'POINTS_REDEEM',
          totalAmountFen: 0,
          userId: 'u1',
          productId: null,
          giftId: null,
        })),
      },
      product: { findUnique: vi.fn(async () => null) },
      gift: { findUnique: vi.fn(async () => null) },
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
    };
    const service = createService(prisma, settlement);
    await service.verifyRedeemOrder('WS20261216CCCCCC');
    expect(settlement.recordForOrderSafe).toHaveBeenCalledWith('o3', 'verifyRedeemOrder');
  });

  it('syncFromWechatIfNeeded（微信侧确认收货）→ COMPLETED 后落账', async () => {
    const order = {
      id: 'o4',
      orderNo: 'WS20261216DDDDDD',
      status: 'SHIPPED',
      userId: null,
      paidTransactionId: 'wx_tx_4',
      productId: null,
      giftId: null,
    };
    const prisma: any = {
      order: {
        findUnique: vi.fn(async () => order),
        update: vi.fn(async () => ({ ...order, status: 'COMPLETED' })),
      },
      product: { findUnique: vi.fn(async () => null) },
      gift: { findUnique: vi.fn(async () => null) },
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
    };
    const service = createService(prisma, settlement);
    await service.syncFromWechatIfNeeded('o4');
    expect(settlement.recordForOrderSafe).toHaveBeenCalledWith('o4', 'syncFromWechat');
  });

  it('记账异常不阻塞订单完成（confirmReceipt 仍返回 COMPLETED）', async () => {
    settlement.recordForOrderSafe.mockRejectedValue(new Error('ledger boom'));
    const order = {
      id: 'o5',
      orderNo: 'WS20261216EEEEEE',
      status: 'SHIPPED',
      userId: 'u1',
      paidTransactionId: null,
      productId: null,
      giftId: null,
    };
    const prisma: any = {
      order: {
        findFirst: vi.fn(async () => order),
        update: vi.fn(async () => ({ ...order, status: 'COMPLETED' })),
      },
      product: { findUnique: vi.fn(async () => null) },
      gift: { findUnique: vi.fn(async () => null) },
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
    };
    const service = createService(prisma, settlement);
    const result = await service.confirmReceipt('WS20261216EEEEEE', 'u1');
    expect(result.status).toBe('COMPLETED');
  });

  it('handleRefundCallback 全额退款 → 事务内调用作废', async () => {
    const order = {
      id: 'o6',
      orderNo: 'WS20261216FFFFFF',
      status: 'REFUNDING',
      source: 'MINIAPP',
      totalAmountFen: 10000,
      refundAmountFen: 10000,
      contactId: null,
      userId: null,
      giftId: null,
    };
    const tx: any = {
      order: {
        findUnique: vi.fn(async () => order),
        update: vi.fn(async () => ({ ...order, status: 'REFUNDED' })),
      },
      orderItem: { findMany: vi.fn(async () => []) },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const service = createService(prisma, settlement);
    const result = await service.handleRefundCallback('WS20261216FFFFFF');
    expect(result.status).toBe('REFUNDED');
    expect(settlement.voidForOrderFullRefundInTx).toHaveBeenCalledWith(tx, 'o6');
  });

  it('handleRefundCallback 退款作废投递失败不阻塞退款', async () => {
    settlement.voidForOrderFullRefundInTx.mockRejectedValue(new Error('void boom'));
    const order = {
      id: 'o7',
      orderNo: 'WS20261216GGGGGG',
      status: 'REFUNDING',
      source: 'MINIAPP',
      totalAmountFen: 5000,
      refundAmountFen: 5000,
      contactId: null,
      userId: null,
      giftId: null,
    };
    const tx: any = {
      order: {
        findUnique: vi.fn(async () => order),
        update: vi.fn(async () => ({ ...order, status: 'REFUNDED' })),
      },
      orderItem: { findMany: vi.fn(async () => []) },
    };
    const prisma: any = { $transaction: vi.fn(async (fn: any) => fn(tx)) };
    const service = createService(prisma, settlement);
    const result = await service.handleRefundCallback('WS20261216GGGGGG');
    expect(result.status).toBe('REFUNDED');
  });
});
