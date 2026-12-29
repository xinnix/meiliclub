import { describe, expect, it, vi } from 'vitest';
import { OrderService } from './order.service';
import { SettlementService } from '../../settlement/services/settlement.service';
import { ReferralService } from '../../referral/services/referral.service';

describe('OrderService（商城抵扣券 / 0元免兑 / 售后取消与退款退券）', () => {
  function buildOrderService(overrides: Record<string, any> = {}) {
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    let createdOrder: any = null;
    const prisma: any = {
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
      product: {
        findMany: vi.fn(async () => [
          {
            id: 'p1',
            name: '修护精华',
            slug: 'serum',
            status: 'ACTIVE',
            priceFen: overrides.priceFen ?? 19900,
            stock: 10,
            categoryId: 'cat-1',
            categoryRef: { displayOnly: false },
          },
        ]),
        updateMany: vi.fn(async () => ({ count: 1 })),
        update: vi.fn(async () => ({ id: 'p1', stock: 10 })),
        findUnique: vi.fn(async () => ({ id: 'p1', stock: 9 })),
      },
      productStockLog: {
        create: vi.fn(async () => ({ id: 'log-1' })),
        createMany: vi.fn(async () => ({ count: 1 })),
      },
      address: {
        findFirst: vi.fn(async () => ({
          id: 'addr-1',
          receiver: '张三',
          phone: '13800138000',
          province: '浙江省',
          city: '杭州市',
          district: '滨江区',
          detail: '网商路1号',
        })),
      },
      channelBinding: {
        findFirst: vi.fn(async () => null),
      },
      coupon: {
        findUnique: vi.fn(async () =>
          overrides.coupon !== undefined
            ? overrides.coupon
            : {
                id: 'cpn-1',
                userId: 'u1',
                claimedUserId: 'u1',
                status: 'ISSUED',
                expireAt: future,
                template: {
                  id: 'tpl-1',
                  name: '新人立减券',
                  kind: 'MALL_DISCOUNT',
                  applyScopeType: 'ALL',
                  applyScopeIds: [],
                  minOrderFen: 0,
                  discountFen: overrides.discountFen ?? 5000,
                  validityType: 'RELATIVE_DAYS',
                  validStartAt: null,
                  validEndAt: null,
                },
              },
        ),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      order: {
        create: vi.fn(async ({ data }: any) => {
          createdOrder = {
            id: 'ord-1',
            orderNo: data.orderNo,
            items: [],
            ...data,
          };
          return createdOrder;
        }),
        findUnique: vi.fn(async () => overrides.existingOrder ?? createdOrder),
        findFirst: vi.fn(async () => overrides.existingOrder ?? createdOrder),
        updateMany: vi.fn(async () => ({ count: 1 })),
        update: vi.fn(async ({ data }: any) => ({
          ...(overrides.existingOrder ?? createdOrder ?? {}),
          ...data,
        })),
      },
      orderItem: {
        findMany: vi.fn(async () => [
          { id: 'oi-1', productId: 'p1', quantity: 1, stockReserved: true },
        ]),
        createMany: vi.fn(async () => ({ count: 1 })),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      profitSharingLedger: {
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      userServiceReminder: {
        create: vi.fn(async () => ({ id: 'rem-1' })),
        upsert: vi.fn(async () => ({ id: 'rem-1' })),
      },
      user: {
        update: vi.fn(async () => ({})),
      },
    };

    const orderNoService: any = { generate: vi.fn(async () => 'WS20270109AAA001') };
    const pointsService: any = {
      grantForOrderPaid: vi.fn(async () => null),
      revokeForOrderRefund: vi.fn(async () => ({ revoked: 100 })),
    };
    const giftService: any = { refundStaffRedeemPoints: vi.fn(async () => null) };
    const membershipService: any = {
      grantForOrderPaid: vi.fn(async () => null),
      deductForOrderRefund: vi.fn(async () => null),
      applyGrowth: vi.fn(async () => null),
    };
    const copilotTaskService: any = { createForOrder: vi.fn(async () => null) };
    const wechatService: any = { uploadShippingInfo: vi.fn(async () => null) };
    const customerProfileService: any = { touch: vi.fn(async () => null) };
    const eventService: any = { emit: vi.fn(async () => null) };
    const userReminder: any = {
      create: vi.fn(async () => ({ id: 'rem-1' })),
      recordOnce: vi.fn(async () => ({ id: 'rem-1' })),
    };
    const settlementService: any = {
      recordForOrder: vi.fn(async () => null),
      voidForOrderFullRefundInTx: vi.fn(async () => null),
    };

    const service = new OrderService(
      prisma,
      orderNoService,
      pointsService,
      giftService,
      membershipService,
      copilotTaskService,
      wechatService,
      customerProfileService,
      eventService,
      userReminder,
      settlementService,
    );
    return { service, prisma, pointsService, settlementService, membershipService, userReminder };
  }

  it('部分抵扣下单：扣库存、写 OrderItem、原子核销券、建 PENDING 单（skipPayment=false）', async () => {
    const ctx = buildOrderService({ priceFen: 19900, discountFen: 5000 });
    const res = await ctx.service.createMiniappOrder({
      userId: 'u1',
      addressId: 'addr-1',
      items: [{ productId: 'p1', quantity: 1 }],
      couponId: 'cpn-1',
    });

    expect(res.status).toBe('PENDING');
    expect(res.skipPayment).toBe(false);
    expect(res.originalAmountFen).toBe(19900);
    expect(res.discountFen).toBe(5000);
    expect(res.totalAmountFen).toBe(14900);
    expect(res.discountCouponId).toBe('cpn-1');
    expect(ctx.prisma.orderItem.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ productId: 'p1', quantity: 1, stockReserved: true }),
        ]),
      }),
    );
    expect(ctx.prisma.coupon.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'cpn-1',
          status: 'ISSUED',
          expireAt: { gt: expect.any(Date) },
        }),
        data: expect.objectContaining({ status: 'REDEEMED' }),
      }),
    );
  });

  it('0 元免兑下单：面额 >= 商品价直接置 PAID 并返回 skipPayment=true', async () => {
    const ctx = buildOrderService({ priceFen: 19900, discountFen: 29900 });
    const res = await ctx.service.createMiniappOrder({
      userId: 'u1',
      addressId: 'addr-1',
      items: [{ productId: 'p1', quantity: 1 }],
      couponId: 'cpn-1',
    });

    expect(res.status).toBe('PAID');
    expect(res.skipPayment).toBe(true);
    expect(res.totalAmountFen).toBe(0);
    expect(res.discountFen).toBe(19900);
    expect(res.paidAt).toBeInstanceOf(Date);
  });

  it('0 元直付单取消退回：回补库存、退回未过期抵扣券、作废分账流水', async () => {
    const future = new Date(Date.now() + 86400_000);
    const ctx = buildOrderService({
      existingOrder: {
        id: 'ord-0',
        orderNo: 'WS0001',
        status: 'PAID',
        source: 'MINIAPP',
        totalAmountFen: 0,
        stockReserved: true,
        discountCouponId: 'cpn-1',
        userId: 'u1',
        refundRequestStatus: 'PENDING',
        metadata: {},
      },
      coupon: {
        id: 'cpn-1',
        status: 'REDEEMED',
        expireAt: future,
        template: { kind: 'MALL_DISCOUNT' },
      },
    });

    const result = await ctx.service.cancelZeroAmountOrder('ord-0', '用户申请取消', {
      reviewedById: 'admin-1',
    });

    expect(result).toBeTruthy();
    expect(ctx.prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'ord-0', totalAmountFen: 0 }),
        data: expect.objectContaining({ status: 'CANCELLED', refundRequestStatus: 'APPROVED' }),
      }),
    );
    expect(ctx.prisma.product.update).toHaveBeenCalled();
    expect(ctx.prisma.coupon.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cpn-1', status: 'REDEEMED' },
        data: { status: 'ISSUED', redeemedAt: null },
      }),
    );
    expect(ctx.settlementService.voidForOrderFullRefundInTx).toHaveBeenCalledWith(
      ctx.prisma,
      'ord-0',
    );
  });

  it('handleRefundCallback：整单全额退款退回未过期抵扣券并撤回支付所得积分；部分退款不退券', async () => {
    const future = new Date(Date.now() + 86400_000);
    const fullCtx = buildOrderService({
      existingOrder: {
        id: 'ord-pay',
        orderNo: 'WS-PAY-1',
        status: 'REFUNDING',
        userId: 'u1',
        totalAmountFen: 14900,
        refundAmountFen: 14900,
        discountCouponId: 'cpn-1',
        stockReserved: true,
        metadata: {},
      },
      coupon: {
        id: 'cpn-1',
        status: 'REDEEMED',
        expireAt: future,
        template: { kind: 'MALL_DISCOUNT' },
      },
    });

    await fullCtx.service.handleRefundCallback('WS-PAY-1');

    expect(fullCtx.prisma.coupon.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cpn-1', status: 'REDEEMED' },
        data: { status: 'ISSUED', redeemedAt: null },
      }),
    );
    expect(fullCtx.pointsService.revokeForOrderRefund).toHaveBeenCalledWith(
      fullCtx.prisma,
      expect.objectContaining({ orderId: 'ord-pay', userId: 'u1', refundAmountFen: 14900 }),
    );

    const partialCtx = buildOrderService({
      existingOrder: {
        id: 'ord-pay-2',
        orderNo: 'WS-PAY-2',
        status: 'REFUNDING',
        userId: 'u1',
        totalAmountFen: 14900,
        refundAmountFen: 5000,
        discountCouponId: 'cpn-1',
        stockReserved: true,
        metadata: {},
      },
    });
    await partialCtx.service.handleRefundCallback('WS-PAY-2');
    expect(partialCtx.prisma.coupon.updateMany).not.toHaveBeenCalled();
  });

  it('售后申请与审核拒绝：拒绝到店体验券已核销单；普通单提交与拒绝并通知用户', async () => {
    const storeCompletedCtx = buildOrderService({
      existingOrder: {
        id: 'ord-sv',
        orderNo: 'WS-SV-1',
        userId: 'u1',
        source: 'STORE_COUPON',
        status: 'COMPLETED',
        refundRequestStatus: 'NONE',
      },
    });
    await expect(
      storeCompletedCtx.service.submitRefundRequest('WS-SV-1', 'u1', { reason: '想撤销' }),
    ).rejects.toThrow('已核销');

    const regularCtx = buildOrderService({
      existingOrder: {
        id: 'ord-reg',
        orderNo: 'WS-REG-1',
        userId: 'u1',
        source: 'MINIAPP',
        status: 'PAID',
        refundRequestStatus: 'PENDING',
      },
    });
    await regularCtx.service.rejectRefundRequest('ord-reg', '已打包发出无法拦截', 'admin-1');
    expect(regularCtx.prisma.userServiceReminder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'u1',
          title: '售后申请未通过审核',
        }),
      }),
    );
  });
});

describe('SettlementService & ReferralService 0元单边界保护', () => {
  it('SettlementService.recordForOrderInTx 跳过 0 元非 STORE_COUPON 单，不写全 0 分账流水', async () => {
    const tx: any = {
      profitSharingLedger: {
        findUnique: vi.fn(async () => null),
        create: vi.fn(),
      },
      order: {
        findUnique: vi.fn(async () => ({
          id: 'ord-free',
          orderNo: 'WS-FREE-1',
          source: 'MINIAPP',
          status: 'COMPLETED',
          totalAmountFen: 0,
          profitSharable: true,
          storeExternalId: 100,
          dealerExternalId: 200,
          beauticianExternalId: 300,
          attributionStoreId: 's1',
          metadata: {},
          items: [],
        })),
      },
    };
    const svc = new SettlementService(tx, {} as any);
    const res = await svc.recordForOrderInTx(tx, 'ord-free');
    expect(res).toEqual({ recorded: false, reason: 'INVALID_BASE' });
    expect(tx.profitSharingLedger.create).not.toHaveBeenCalled();
  });

  it('ReferralService.bind 统计老客历史单时排除 0 元券/积分单', async () => {
    let createdOrder: any = null;
    const prisma: any = {
      user: {
        findFirst: vi.fn(async () => ({ id: 'u-ref', nickname: '老客', refereeReferral: null })),
        findUnique: vi.fn(async () => ({ id: 'u-new', phone: null })),
      },
      referralRelation: {
        findUnique: vi.fn(async () => null),
        create: vi.fn(async () => ({ id: 'rel-1' })),
      },
      order: {
        count: vi.fn(async () => 0),
      },
    };
    const eventService: any = { emit: vi.fn(async () => null) };
    const svc = new ReferralService(prisma, eventService);
    const res = await svc.bind('u-new', { code: 'REF123', source: 'SHARE_MALL' });
    expect(res.bound).toBe(true);
    expect(prisma.order.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'u-new',
          totalAmountFen: { gt: 0 },
          source: { notIn: ['COUPON_REDEEM', 'STORE_COUPON', 'POINTS_REDEEM'] },
        }),
      }),
    );
  });
});
