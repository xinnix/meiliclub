import { describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import { orderRouter } from './order.router';

const ORDER = {
  id: 'o1',
  orderNo: 'ORD20261225001',
  status: 'COMPLETED',
  source: 'MINIAPP',
  totalAmountFen: 100000,
};

const LEDGER = {
  id: 'l1',
  orderId: 'o1',
  orderNo: 'ORD20261225001',
  status: 'PENDING',
  payeeType: 'BRAND',
  calcBaseFen: 100000,
  dealerRateBps: 1250,
  dealerAmountFen: 12500,
  storeRateBps: 500,
  storeAmountFen: 5000,
  beauticianRateBps: 300,
  beauticianAmountFen: 3000,
  brandAmountFen: 79500,
  recordedAt: new Date('2026-12-25T02:00:00.000Z'),
  ruleSnapshot: { rule: { id: 'rule_1' } },
};

function makeCaller(permissions: string[], ledger: unknown = null) {
  const prisma = {
    order: { findUnique: vi.fn(async () => ORDER) },
    profitSharingLedger: { findUnique: vi.fn(async () => ledger) },
  };
  const caller = orderRouter.createCaller({
    prisma,
    user: { id: 'admin_1', email: 'admin@example.com', permissions, roles: [] },
  } as any);
  return { caller: caller as any, prisma };
}

async function trpcCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof TRPCError ? e.code : `not-TRPCError:${String(e)}`;
  }
  return 'no-error';
}

describe('orderRouter.getOne 分账信息', () => {
  it('有 settlement:read 且有流水：按 orderId 查流水并随订单返回', async () => {
    const { caller, prisma } = makeCaller(['order:read', 'settlement:read'], LEDGER);

    const res = await caller.getOne({ id: 'o1' });

    expect(prisma.profitSharingLedger.findUnique).toHaveBeenCalledWith({
      where: { orderId: 'o1' },
    });
    expect(res.orderNo).toBe('ORD20261225001');
    expect(res.profitSharing).toEqual({ ledger: LEDGER });
  });

  it('有 settlement:read 但无流水：返回 profitSharing.ledger = null', async () => {
    const { caller, prisma } = makeCaller(['order:read', 'settlement:read'], null);

    const res = await caller.getOne({ id: 'o1' });

    expect(prisma.profitSharingLedger.findUnique).toHaveBeenCalledWith({
      where: { orderId: 'o1' },
    });
    expect(res.profitSharing).toEqual({ ledger: null });
  });

  it('无 settlement:read：不查流水且不返回 profitSharing 字段', async () => {
    const { caller, prisma } = makeCaller(['order:read'], LEDGER);

    const res = await caller.getOne({ id: 'o1' });

    expect(prisma.profitSharingLedger.findUnique).not.toHaveBeenCalled();
    expect(res).not.toHaveProperty('profitSharing');
    expect(res.orderNo).toBe('ORD20261225001');
  });

  it('super_admin 视为具备 settlement:read 权限', async () => {
    const prisma = {
      order: { findUnique: vi.fn(async () => ORDER) },
      profitSharingLedger: { findUnique: vi.fn(async () => LEDGER) },
    };
    const caller = orderRouter.createCaller({
      prisma,
      user: {
        id: 'admin_super',
        email: 'super@example.com',
        permissions: ['order:read'],
        roles: [{ slug: 'super_admin' }],
      },
    } as any);

    const res = await (caller as any).getOne({ id: 'o1' });

    expect(res.profitSharing).toEqual({ ledger: LEDGER });
  });

  it('无 order:read 权限返回 FORBIDDEN', async () => {
    const { caller } = makeCaller([], LEDGER);
    expect(await trpcCode(caller.getOne({ id: 'o1' }))).toBe('FORBIDDEN');
  });
});
