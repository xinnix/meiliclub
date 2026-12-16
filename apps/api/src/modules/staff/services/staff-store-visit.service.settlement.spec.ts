import { describe, expect, it, vi } from 'vitest';
import type { StaffIdentity } from '../staff.tokens';
import { StaffStoreVisitService } from './staff-store-visit.service';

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
    orderNo: 'WS20261216STORE1',
    userId: 'u1',
    status: 'PAID',
    fulfillType: 'STORE_VISIT',
    storeId: 's1',
    expireAt: new Date('2027-01-06T00:00:00Z'),
    originalAmountFen: 39800,
    discountFen: 39800,
    store: { id: 's1', name: '滨江店', address: '滨江路 1 号', dealer: { externalId: 9 } },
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

function createCtx(settlement?: any) {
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
  const service = new StaffStoreVisitService(prisma, events as any, settings as any, settlement);
  return { service, prisma, events };
}

describe('StaffStoreVisitService 到店券核销 → 分账落账', () => {
  it('核销事务内（StoreSettlementRecord 写入后）调用幂等落账', async () => {
    const settlement = {
      recordForOrderInTx: vi.fn(async () => ({ recorded: true, ledger: { id: 'l1' } })),
    };
    const ctx = createCtx(settlement as any);
    const res = await ctx.service.fulfill(storeStaffCtx, 'o1');
    expect(res.orderStatus).toBe('COMPLETED');
    expect(ctx.prisma.storeSettlementRecord.upsert).toHaveBeenCalled();
    expect(settlement.recordForOrderInTx).toHaveBeenCalledWith(ctx.prisma, 'o1');
  });

  it('落账超上限/抛错不回滚核销', async () => {
    const settlement = {
      recordForOrderInTx: vi.fn(async () => {
        throw new Error('ledger boom');
      }),
    };
    const ctx = createCtx(settlement as any);
    const res = await ctx.service.fulfill(storeStaffCtx, 'o1');
    expect(res.orderStatus).toBe('COMPLETED');
    expect(ctx.prisma.order.updateMany).toHaveBeenCalled();
    expect(ctx.prisma.storeSettlementRecord.upsert).toHaveBeenCalled();
  });

  it('超上限返回 CAP_EXCEEDED 同样不阻塞核销', async () => {
    const settlement = {
      recordForOrderInTx: vi.fn(async () => ({
        recorded: false,
        reason: 'CAP_EXCEEDED',
        error: { code: 'CAP_EXCEEDED', message: '超上限' },
      })),
    };
    const ctx = createCtx(settlement as any);
    const res = await ctx.service.fulfill(storeStaffCtx, 'o1');
    expect(res.orderStatus).toBe('COMPLETED');
  });
});
