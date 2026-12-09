import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStoreVisitToken } from '@meiliclub/shared';
import type { StaffIdentity } from '../staff.tokens';
import { STAFF_STORE_VISIT_ERRORS, StaffStoreVisitService } from './staff-store-visit.service';

/**
 * 员工核销（方案 §五 / §十二-10）：范围校验 + 状态机幂等 + 应结凭证唯一。
 */

const storeStaffCtx: StaffIdentity = {
  accountId: 'acc1',
  staffExtId: 11,
  scope: 'STORE',
  dealerId: 9,
  name: '美容师甲',
  identities: [],
};

function orderRow(overrides: Record<string, any> = {}) {
  return {
    id: 'o1',
    orderNo: 'WS20261207ABC001',
    userId: 'u1',
    status: 'PAID',
    fulfillType: 'STORE_VISIT',
    storeId: 's1',
    expireAt: new Date('2027-01-06T00:00:00Z'),
    originalAmountFen: 39800,
    discountFen: 39800,
    store: {
      id: 's1',
      name: '滨江店',
      address: '滨江路 1 号',
      dealer: { externalId: 9 },
    },
    user: { nickname: '小美', username: 'user1' },
    product: { name: '屏障修护护理 60 分钟' },
    discountCoupon: {
      id: 'c1',
      status: 'ISSUED',
      expireAt: new Date('2027-01-06T00:00:00Z'),
      template: { name: '屏障修护护理', storeSettlementFen: 5000, displayPriceFen: 39800 },
    },
    settlementRecord: null,
    ...overrides,
  };
}

function createCtx() {
  const prisma: any = {
    order: {
      findFirst: vi.fn(async () => orderRow()),
      findUnique: vi.fn(async () => orderRow()),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    coupon: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      findUnique: vi.fn(async () => ({ status: 'REDEEMED' })),
    },
    storeStaff: {
      findUnique: vi.fn(async () => ({ id: 'st1', storeId: 's1', isActive: true })),
    },
    storeSettlementRecord: {
      upsert: vi.fn(async () => ({ id: 'sr1', amountFen: 5000, status: 'PENDING' })),
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const events = { emit: vi.fn(async () => ({})) };
  const settings = { get: vi.fn(() => 'test-secret') };
  const service = new StaffStoreVisitService(prisma, events as any, settings as any);
  return { service, prisma, events, settings };
}

describe('StaffStoreVisitService.getByCode', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('验签通过返回订单摘要（项目/昵称/门店/券状态）', async () => {
    const token = await createStoreVisitToken('test-secret', 'WS20261207ABC001');

    const result = await ctx.service.getByCode(storeStaffCtx, token);

    expect(result).toMatchObject({
      orderId: 'o1',
      orderNo: 'WS20261207ABC001',
      productName: '屏障修护护理 60 分钟',
      customerNickname: '小美',
      store: { id: 's1', name: '滨江店' },
      couponStatus: 'ISSUED',
      canFulfill: true,
    });
  });

  it('券码被篡改 → CODE_INVALID', async () => {
    const token = await createStoreVisitToken('test-secret', 'WS20261207ABC001');

    await expect(
      ctx.service.getByCode(storeStaffCtx, `${token.slice(0, -1)}0`),
    ).rejects.toMatchObject({ errorCode: STAFF_STORE_VISIT_ERRORS.CODE_INVALID });
  });

  it('订单不属于本门店（STORE 范围）→ 403', async () => {
    ctx.prisma.order.findFirst.mockResolvedValue(orderRow({ storeId: 's-other' }));
    const token = await createStoreVisitToken('test-secret', 'WS20261207ABC001');

    await expect(ctx.service.getByCode(storeStaffCtx, token)).rejects.toMatchObject({
      errorCode: STAFF_STORE_VISIT_ERRORS.OUT_OF_SCOPE,
    });
  });

  it('员工未配对门店美容师档案 → 403', async () => {
    ctx.prisma.storeStaff.findUnique.mockResolvedValue(null);
    const token = await createStoreVisitToken('test-secret', 'WS20261207ABC001');

    await expect(ctx.service.getByCode(storeStaffCtx, token)).rejects.toMatchObject({
      errorCode: STAFF_STORE_VISIT_ERRORS.NO_STORE_BINDING,
    });
  });

  it('DEALER 范围：辖区门店放行，跨经销商拒绝', async () => {
    const dealerStaff: StaffIdentity = { ...storeStaffCtx, scope: 'DEALER', dealerId: 9 };
    const token = await createStoreVisitToken('test-secret', 'WS20261207ABC001');

    await expect(ctx.service.getByCode(dealerStaff, token)).resolves.toMatchObject({
      orderId: 'o1',
    });

    const otherDealer: StaffIdentity = { ...dealerStaff, dealerId: 7 };
    await expect(ctx.service.getByCode(otherDealer, token)).rejects.toMatchObject({
      errorCode: STAFF_STORE_VISIT_ERRORS.OUT_OF_SCOPE,
    });
  });
});

describe('StaffStoreVisitService.fulfill', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('正常核销：订单 COMPLETED + 券 REDEEMED + 应结凭证 + 事件', async () => {
    const result = await ctx.service.fulfill(storeStaffCtx, 'o1');

    expect(ctx.prisma.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', source: 'STORE_COUPON', status: 'PAID', fulfillType: 'STORE_VISIT' },
      data: { status: 'COMPLETED', confirmedAt: expect.any(Date) },
    });
    expect(ctx.prisma.coupon.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', status: 'ISSUED' },
      data: { status: 'REDEEMED', redeemedAt: expect.any(Date) },
    });
    expect(ctx.prisma.storeSettlementRecord.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orderId: 'o1' },
        create: expect.objectContaining({
          orderId: 'o1',
          storeId: 's1',
          storeStaffId: 'st1',
          couponId: 'c1',
          amountFen: 5000,
          source: 'STORE_COUPON_FULFILL',
          status: 'PENDING',
        }),
      }),
    );
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'order.store_visit_fulfilled',
        userId: 'u1',
        dedupeKey: 'order-store-visit-fulfilled:o1',
        payload: expect.objectContaining({
          settlementId: 'sr1',
          amountFen: 5000,
          fulfilledByStaffExtId: 11,
        }),
      }),
    );
    expect(result).toMatchObject({
      orderStatus: 'COMPLETED',
      couponStatus: 'REDEEMED',
      settlement: { id: 'sr1', amountFen: 5000 },
      idempotent: false,
    });
  });

  it('重复核销：已 COMPLETED 返回同一结果，不再写凭证/事件', async () => {
    ctx.prisma.order.findUnique.mockResolvedValue(
      orderRow({
        status: 'COMPLETED',
        discountCoupon: {
          ...orderRow().discountCoupon,
          status: 'REDEEMED',
        },
        settlementRecord: { id: 'sr1', amountFen: 5000, status: 'PENDING' },
      }),
    );

    const result = await ctx.service.fulfill(storeStaffCtx, 'o1');

    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      orderStatus: 'COMPLETED',
      idempotent: true,
      settlement: { id: 'sr1', amountFen: 5000 },
    });
  });

  it('越权门店：拒绝且不写任何状态', async () => {
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ storeId: 's-other' }));

    await expect(ctx.service.fulfill(storeStaffCtx, 'o1')).rejects.toMatchObject({
      errorCode: STAFF_STORE_VISIT_ERRORS.OUT_OF_SCOPE,
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.events.emit).not.toHaveBeenCalled();
  });

  it('已关单（CANCELLED）拒绝核销', async () => {
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ status: 'CANCELLED' }));

    await expect(ctx.service.fulfill(storeStaffCtx, 'o1')).rejects.toMatchObject({
      errorCode: STAFF_STORE_VISIT_ERRORS.INVALID_STATUS,
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('非到店单拒绝核销', async () => {
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ fulfillType: 'MAIL' }));

    await expect(ctx.service.fulfill(storeStaffCtx, 'o1')).rejects.toMatchObject({
      errorCode: STAFF_STORE_VISIT_ERRORS.NOT_STORE_VISIT,
    });
  });
});
