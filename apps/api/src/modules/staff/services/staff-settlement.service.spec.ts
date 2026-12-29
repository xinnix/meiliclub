import { describe, expect, it, vi } from 'vitest';
import type { StaffIdentity } from '../staff.tokens';
import { StaffSettlementService } from './staff-settlement.service';
import { ForbiddenBusinessException } from '../../../core/exceptions';

function ledgerRow(overrides: Record<string, any> = {}) {
  return {
    id: 'l1',
    orderId: 'o1',
    orderNo: 'WS20261223AAA',
    source: 'MINIAPP',
    payeeType: 'BRAND',
    calcBaseFen: 10000,
    dealerRateBps: 1000,
    dealerAmountFen: 1000,
    storeRateBps: 500,
    storeAmountFen: 500,
    beauticianRateBps: 0,
    beauticianAmountFen: 0,
    beauticianExternalId: null,
    brandAmountFen: 8500,
    dealerExternalId: 201,
    storeExternalId: 101,
    storeId: 'store1',
    dealerId: 'dealer1',
    dealerMerchantId: null,
    storeMerchantId: null,
    status: 'PENDING',
    settledAt: null,
    settledBy: null,
    settleNote: null,
    ruleSnapshot: null,
    recordedAt: new Date('2026-12-23T02:00:00.000Z'),
    updatedAt: new Date('2026-12-23T02:00:00.000Z'),
    ...overrides,
  };
}

function staff(overrides: Partial<StaffIdentity> = {}): StaffIdentity {
  return {
    accountId: 'acc1',
    staffExtId: 11,
    scope: 'HQ',
    dealerId: 0,
    name: '测试员工',
    identities: [],
    ...overrides,
  };
}

function setup(
  opts: {
    ledger?: Record<string, any> | null;
    dealerById?: { name: string } | null;
    dealerByExt?: { name: string } | null;
    store?: { name: string } | null;
    storeStaff?: { storeId: string | null } | null;
    beauticianStoreStaffName?: string | null;
    staffAccountIdentities?: unknown;
  } = {},
) {
  const prisma: any = {
    profitSharingLedger: {
      findUnique: vi.fn(async () => (opts.ledger === undefined ? ledgerRow() : opts.ledger)),
    },
    dealer: {
      findUnique: vi.fn(async (args: any) => {
        if (args.where?.id) return opts.dealerById ?? null;
        return opts.dealerByExt ?? null;
      }),
    },
    store: {
      findUnique: vi.fn(async () => (opts.store === undefined ? { name: '滨江店' } : opts.store)),
    },
    storeStaff: {
      findUnique: vi.fn(async (args: any) => {
        if (args.select?.name) {
          return opts.beauticianStoreStaffName ? { name: opts.beauticianStoreStaffName } : null;
        }
        return opts.storeStaff ?? null;
      }),
    },
    staffAccount: {
      findUnique: vi.fn(async () => ({ identities: opts.staffAccountIdentities ?? [] })),
    },
  };
  return { service: new StaffSettlementService(prisma), prisma };
}

describe('StaffSettlementService.getLedgerDetailForStaff 权限矩阵', () => {
  it('HQ：任意流水可看，viewerRole=HQ，viewerAmountFen=null，字段齐全', async () => {
    const { service } = setup({ dealerById: { name: '华东经销商' } });

    const res = await service.getLedgerDetailForStaff(staff({ scope: 'HQ' }), 'l1');

    expect(res).toEqual({
      id: 'l1',
      orderNo: 'WS20261223AAA',
      source: 'MINIAPP',
      status: 'PENDING',
      calcBaseFen: 10000,
      feeRateBps: 0,
      feeAmountFen: 0,
      distributableBaseFen: 10000,
      dealerRateBps: 1000,
      dealerAmountFen: 1000,
      storeRateBps: 500,
      storeAmountFen: 500,
      beauticianRateBps: 0,
      beauticianAmountFen: 0,
      brandAmountFen: 8500,
      dealerName: '华东经销商',
      storeName: '滨江店',
      beauticianName: null,
      recordedAt: '2026-12-23T02:00:00.000Z',
      settledAt: null,
      settleNote: null,
      viewerRole: 'HQ',
      viewerAmountFen: null,
      shareSettleState: null,
      shareBatchNo: null,
    });
  });

  it('DEALER：仅本人 dealerExternalId 流水可看，viewerAmountFen=dealerAmountFen', async () => {
    const { service } = setup();
    const res = await service.getLedgerDetailForStaff(
      staff({ scope: 'DEALER', dealerId: 201 }),
      'l1',
    );
    expect(res.viewerRole).toBe('DEALER');
    expect(res.viewerAmountFen).toBe(1000);
    expect(res.dealerAmountFen).toBe(1000);
    expect(res.storeAmountFen).toBe(500);
  });

  it('DEALER：他人流水 → 403', async () => {
    const { service, prisma } = setup();
    await expect(
      service.getLedgerDetailForStaff(staff({ scope: 'DEALER', dealerId: 999 }), 'l1'),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
    expect(prisma.dealer.findUnique).not.toHaveBeenCalled();
  });

  it('STORE：storeExternalId === staff.dealerId → 放行，viewerAmountFen=storeAmountFen', async () => {
    const { service, prisma } = setup();
    const res = await service.getLedgerDetailForStaff(
      staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 }),
      'l1',
    );
    expect(res.viewerRole).toBe('STORE');
    expect(res.viewerAmountFen).toBe(500);
    // 外键口径命中，无需查 StoreStaff 配对
    expect(prisma.storeStaff.findUnique).not.toHaveBeenCalled();
  });

  it('STORE：storeExternalId 不同但 StoreStaff 配对门店与 ledger.storeId 一致 → 放行', async () => {
    const { service, prisma } = setup({
      ledger: ledgerRow({ storeExternalId: 999 }),
      storeStaff: { storeId: 'store1' },
    });
    const res = await service.getLedgerDetailForStaff(
      staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 }),
      'l1',
    );
    expect(res.viewerRole).toBe('STORE');
    expect(res.viewerAmountFen).toBe(500);
    expect(prisma.storeStaff.findUnique).toHaveBeenCalledWith({
      where: { externalId: 11 },
      select: { storeId: true },
    });
  });

  it('STORE：两条路都不命中 → 403', async () => {
    const { service } = setup({
      ledger: ledgerRow({ storeExternalId: 999, storeId: 'store_other' }),
      storeStaff: { storeId: 'store1' },
    });
    await expect(
      service.getLedgerDetailForStaff(
        staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 }),
        'l1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
  });

  it('STORE：无 StoreStaff 配对且外键不匹配 → 403', async () => {
    const { service } = setup({
      ledger: ledgerRow({ storeExternalId: 999 }),
      storeStaff: null,
    });
    await expect(
      service.getLedgerDetailForStaff(
        staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 }),
        'l1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
  });

  it('SELF：无 expert 身份 → 403', async () => {
    const { service, prisma } = setup();
    await expect(
      service.getLedgerDetailForStaff(
        staff({ scope: 'SELF', dealerId: 101, staffExtId: 11 }),
        'l1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
    expect(prisma.staffAccount.findUnique).not.toHaveBeenCalled();
  });

  it('SELF + expert：ledger.beauticianExternalId === staff.staffExtId → BEAUTICIAN 放行', async () => {
    const { service, prisma } = setup({
      ledger: ledgerRow({
        beauticianRateBps: 300,
        beauticianAmountFen: 300,
        beauticianExternalId: 11,
      }),
      beauticianStoreStaffName: '美容师小美',
    });
    const res = await service.getLedgerDetailForStaff(
      staff({ scope: 'SELF', dealerId: 0, staffExtId: 11, identities: ['expert'] }),
      'l1',
    );
    expect(res.viewerRole).toBe('BEAUTICIAN');
    expect(res.viewerAmountFen).toBe(300);
    expect(res.beauticianRateBps).toBe(300);
    expect(res.beauticianAmountFen).toBe(300);
    expect(res.beauticianName).toBe('美容师小美');
    expect(prisma.storeStaff.findUnique).toHaveBeenCalledWith({
      where: { externalId: 11 },
      select: { name: true },
    });
  });

  it('SELF + expert：identities 中 expert extId 与 ledger.beauticianExternalId 匹配 → 放行', async () => {
    const { service } = setup({
      ledger: ledgerRow({
        beauticianAmountFen: 200,
        beauticianExternalId: 301,
      }),
      staffAccountIdentities: [
        { type: 'guide', extId: 11 },
        { type: 'expert', extId: 301 },
      ],
    });
    const res = await service.getLedgerDetailForStaff(
      staff({ scope: 'SELF', dealerId: 0, staffExtId: 11, identities: ['guide', 'expert'] }),
      'l1',
    );
    expect(res.viewerRole).toBe('BEAUTICIAN');
    expect(res.viewerAmountFen).toBe(200);
  });

  it('SELF + expert：beauticianExternalId 不匹配 → 403', async () => {
    const { service } = setup({
      ledger: ledgerRow({ beauticianAmountFen: 200, beauticianExternalId: 999 }),
      staffAccountIdentities: [{ type: 'expert', extId: 301 }],
    });
    await expect(
      service.getLedgerDetailForStaff(
        staff({ scope: 'SELF', dealerId: 0, staffExtId: 11, identities: ['expert'] }),
        'l1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
  });

  it('SELF + expert：流水无美容师份额（beauticianExternalId=null）→ 403', async () => {
    const { service, prisma } = setup();
    await expect(
      service.getLedgerDetailForStaff(
        staff({ scope: 'SELF', dealerId: 0, staffExtId: 11, identities: ['expert'] }),
        'l1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
    expect(prisma.staffAccount.findUnique).not.toHaveBeenCalled();
  });

  it('流水不存在 → 404（可读 message）', async () => {
    const { service } = setup({ ledger: null });
    const err = await service.getLedgerDetailForStaff(staff(), 'missing').catch((e) => e);
    expect(err.getStatus()).toBe(404);
    expect(err.message).toBe('分账记录不存在');
  });

  it('名称/结算字段：dealerId 取不到回退 dealerExternalId；settledAt/settleNote 透出', async () => {
    const { service } = setup({
      ledger: ledgerRow({
        dealerId: null,
        dealerExternalId: 201,
        status: 'SETTLED_OFFLINE',
        settledAt: new Date('2026-12-24T00:00:00.000Z'),
        settleNote: '12 月线下打款',
        source: 'STORE_COUPON',
      }),
      dealerByExt: { name: '华东经销商' },
      store: null,
    });

    const res = await service.getLedgerDetailForStaff(staff(), 'l1');

    expect(res.dealerName).toBe('华东经销商');
    expect(res.storeName).toBeNull();
    expect(res.status).toBe('SETTLED_OFFLINE');
    expect(res.source).toBe('STORE_COUPON');
    expect(res.settledAt).toBe('2026-12-24T00:00:00.000Z');
    expect(res.settleNote).toBe('12 月线下打款');
  });

  it('名称全部查不到 → null（含 beauticianName）', async () => {
    const { service } = setup({
      ledger: ledgerRow({
        dealerId: null,
        dealerExternalId: null,
        storeId: null,
        beauticianExternalId: 301,
      }),
    });
    const res = await service.getLedgerDetailForStaff(staff(), 'l1');
    expect(res.dealerName).toBeNull();
    expect(res.storeName).toBeNull();
    expect(res.beauticianName).toBeNull();
  });
});
