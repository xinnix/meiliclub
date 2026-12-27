import { describe, expect, it, vi } from 'vitest';
import type { StaffIdentity } from '../staff.tokens';
import { ForbiddenBusinessException } from '../../../core/exceptions';
import { StaffSettlementService } from './staff-settlement.service';

function matchCondition(value: any, cond: any): boolean {
  if (cond === null) return value === null || value === undefined;
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    if ('in' in cond && !cond.in.includes(value)) return false;
    if ('not' in cond) {
      if (cond.not === null ? value === null || value === undefined : value === cond.not)
        return false;
    }
    if ('gt' in cond && !(value > cond.gt)) return false;
    if ('gte' in cond && !(value >= cond.gte)) return false;
    if ('lt' in cond && !(value < cond.lt)) return false;
    if ('lte' in cond && !(value <= cond.lte)) return false;
    return true;
  }
  return value === cond;
}

function matchRow(row: any, where: any): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return (cond as any[]).some((c) => matchRow(row, c));
    if (key === 'AND') return (cond as any[]).every((c) => matchRow(row, c));
    return matchCondition(row[key], cond);
  });
}

function table(rows: any[]) {
  return {
    rows,
    findMany: vi.fn(async (args: any = {}) =>
      rows.filter((r) => matchRow(r, args.where)).map((r) => ({ ...r })),
    ),
    findUnique: vi.fn(async (args: any) => {
      const found = rows.find((r) => matchRow(r, args.where));
      return found ? { ...found } : null;
    }),
    count: vi.fn(async (args: any = {}) => rows.filter((r) => matchRow(r, args.where)).length),
  };
}

function batchRow(overrides: Record<string, any> = {}) {
  return {
    id: 'b1',
    batchNo: 'PB20261227-0001',
    beneficiaryType: 'DEALER',
    beneficiaryKey: '201',
    beneficiaryName: '华东经销商',
    periodStart: null,
    periodEnd: null,
    orderCount: 1,
    totalAmountFen: 1000,
    status: 'DRAFT',
    invoiceNo: null,
    invoiceAmountFen: null,
    invoicedAt: null,
    invoiceImageUrls: null,
    invoiceRemark: null,
    invoicedById: null,
    invoicedByName: null,
    invoicedAtSubmit: null,
    settlementMethod: null,
    settledAt: null,
    settledBy: null,
    settleNote: null,
    voucherImageUrls: null,
    createdById: null,
    createdByName: null,
    createdAt: new Date('2026-12-27T00:00:00.000Z'),
    updatedAt: new Date('2026-12-27T00:00:00.000Z'),
    ...overrides,
  };
}

function itemRow(overrides: Record<string, any> = {}) {
  return {
    id: 'i1',
    batchId: 'b1',
    ledgerId: 'l1',
    beneficiaryType: 'DEALER',
    beneficiaryKey: '201',
    amountFen: 1000,
    removedAt: null,
    removedById: null,
    createdAt: new Date('2026-12-27T00:01:00.000Z'),
    ...overrides,
  };
}

function ledgerRow(overrides: Record<string, any> = {}) {
  return {
    id: 'l1',
    orderId: 'o1',
    orderNo: 'WS20261227A',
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
    batches?: any[];
    items?: any[];
    ledgers?: any[];
    orders?: any[];
    storeStaff?: { storeId: string | null } | null;
    staffAccountIdentities?: unknown;
  } = {},
) {
  const prisma: any = {
    profitSharingBatch: table(opts.batches ?? []),
    profitSharingBatchItem: table(opts.items ?? []),
    profitSharingLedger: table(opts.ledgers ?? []),
    profitSharingOrder: table(opts.orders ?? []),
    dealer: {
      findUnique: vi.fn(async () => ({ name: '华东经销商' })),
    },
    store: {
      findUnique: vi.fn(async () => ({ name: '滨江店' })),
    },
    storeStaff: {
      findUnique: vi.fn(async (args: any) => {
        if (args.select?.name) return { name: '美容师小美' };
        return opts.storeStaff === undefined ? { storeId: 'store1' } : opts.storeStaff;
      }),
    },
    staffAccount: {
      findUnique: vi.fn(async () => ({ identities: opts.staffAccountIdentities ?? [] })),
    },
  };
  return { service: new StaffSettlementService(prisma), prisma };
}

const DEALER_201 = staff({ scope: 'DEALER', dealerId: 201 });
const STORE_101 = staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 });
const BEAUTICIAN_301 = staff({
  scope: 'SELF',
  staffExtId: 11,
  identities: ['expert'],
});
const BEAUTICIAN_IDENTITIES = [{ type: 'expert', extId: 301 }];

describe('StaffSettlementService.listLedgersForStaff 范围隔离', () => {
  function buildIsolationSetup() {
    return setup({
      ledgers: [
        ledgerRow({
          id: 'lA',
          orderId: 'oA',
          dealerExternalId: 201,
          storeExternalId: 101,
          storeId: 'store1',
          beauticianExternalId: 301,
          dealerAmountFen: 1000,
          storeAmountFen: 500,
          beauticianAmountFen: 200,
          recordedAt: new Date('2026-12-23T02:00:00.000Z'),
        }),
        ledgerRow({
          id: 'lB',
          orderId: 'oB',
          dealerExternalId: 202,
          storeExternalId: 102,
          storeId: 'store2',
          beauticianExternalId: 302,
          dealerAmountFen: 1000,
          storeAmountFen: 500,
          beauticianAmountFen: 200,
          recordedAt: new Date('2026-12-24T02:00:00.000Z'),
        }),
        ledgerRow({
          id: 'lC',
          orderId: 'oC',
          dealerExternalId: 201,
          storeExternalId: 999,
          storeId: 'store_other',
          beauticianExternalId: 999,
          dealerAmountFen: 0,
          storeAmountFen: 0,
          beauticianAmountFen: 0,
          recordedAt: new Date('2026-12-25T02:00:00.000Z'),
        }),
        ledgerRow({
          id: 'lV',
          orderId: 'oV',
          dealerExternalId: 201,
          storeExternalId: 101,
          storeId: 'store1',
          beauticianExternalId: 301,
          status: 'VOID',
          recordedAt: new Date('2026-12-26T02:00:00.000Z'),
        }),
      ],
      orders: [{ orderId: 'oA', status: 'FINISHED' }],
      staffAccountIdentities: BEAUTICIAN_IDENTITIES,
    });
  }

  it('DEALER 仅看到本人份额 > 0 且非 VOID 的流水；零份额/他人/VOID 均不可见', async () => {
    const { service } = buildIsolationSetup();
    const res = await service.listLedgersForStaff(DEALER_201, {});
    expect(res.list.map((l) => l.id)).toEqual(['lA']);
    expect(res.total).toBe(1);
    expect(res.list[0]).toMatchObject({
      viewerRole: 'DEALER',
      viewerAmountFen: 1000,
      shareSettleState: 'PENDING',
      shareBatchId: null,
      shareBatchNo: null,
      orderStatus: 'FINISHED',
    });
  });

  it('STORE 仅看到本人门店集合的流水；同流水其他门店不可见', async () => {
    const { service } = buildIsolationSetup();
    const res = await service.listLedgersForStaff(STORE_101, {});
    expect(res.list.map((l) => l.id)).toEqual(['lA']);
    expect(res.list[0]).toMatchObject({
      viewerRole: 'STORE',
      viewerAmountFen: 500,
      shareSettleState: 'PENDING',
    });
  });

  it('BEAUTICIAN（SELF+expert）仅看到本人 expert extId 的流水', async () => {
    const { service } = buildIsolationSetup();
    const res = await service.listLedgersForStaff(BEAUTICIAN_301, {});
    expect(res.list.map((l) => l.id)).toEqual(['lA']);
    expect(res.list[0]).toMatchObject({
      viewerRole: 'BEAUTICIAN',
      viewerAmountFen: 200,
      shareSettleState: 'PENDING',
    });
  });

  it('HQ 可看全部非 VOID 流水，viewerRole=HQ / viewerAmountFen=null / shareSettleState=null', async () => {
    const { service } = buildIsolationSetup();
    const res = await service.listLedgersForStaff(staff({ scope: 'HQ' }), {});
    expect(res.list.map((l) => l.id)).toEqual(['lC', 'lB', 'lA']);
    expect(res.total).toBe(3);
    for (const item of res.list) {
      expect(item.viewerRole).toBe('HQ');
      expect(item.viewerAmountFen).toBeNull();
      expect(item.shareSettleState).toBeNull();
    }
    expect(res.list[2].orderStatus).toBe('FINISHED');
    expect(res.list[1].orderStatus).toBeNull();
  });

  it('无权限身份（SELF 无 expert / 未知 scope）→ 403', async () => {
    const { service } = buildIsolationSetup();
    await expect(
      service.listLedgersForStaff(staff({ scope: 'SELF', staffExtId: 11, identities: [] }), {}),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
    await expect(
      service.listLedgersForStaff(staff({ scope: 'BRAND' as any }), {}),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
  });
});

describe('StaffSettlementService.listLedgersForStaff 状态筛选与批次信息', () => {
  function buildStatusSetup() {
    return setup({
      batches: [
        batchRow({
          id: 'bDraft',
          batchNo: 'PB-DRAFT',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          status: 'DRAFT',
        }),
        batchRow({
          id: 'bSettled',
          batchNo: 'PB-SETTLED',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          status: 'SETTLED',
          settlementMethod: 'OFFLINE',
        }),
      ],
      ledgers: [
        ledgerRow({
          id: 'lPending',
          orderId: 'o1',
          storeAmountFen: 0,
          beauticianAmountFen: 0,
          recordedAt: new Date('2026-12-21T02:00:00.000Z'),
        }),
        ledgerRow({
          id: 'lInBatch',
          orderId: 'o2',
          storeAmountFen: 0,
          beauticianAmountFen: 0,
          recordedAt: new Date('2026-12-22T02:00:00.000Z'),
        }),
        ledgerRow({
          id: 'lSettled',
          orderId: 'o3',
          storeAmountFen: 0,
          beauticianAmountFen: 0,
          recordedAt: new Date('2026-12-23T02:00:00.000Z'),
        }),
      ],
      items: [
        itemRow({ id: 'i1', batchId: 'bDraft', ledgerId: 'lInBatch', amountFen: 1000 }),
        itemRow({
          id: 'i2',
          batchId: 'bSettled',
          ledgerId: 'lSettled',
          amountFen: 1000,
          createdAt: new Date('2026-12-27T00:02:00.000Z'),
        }),
      ],
    });
  }

  it('DEALER：PENDING / IN_BATCH / SETTLED 过滤按本人份额结算状态', async () => {
    const { service } = buildStatusSetup();
    const all = await service.listLedgersForStaff(DEALER_201, { status: 'ALL' });
    expect(all.list.map((l) => l.id)).toEqual(['lSettled', 'lInBatch', 'lPending']);
    expect(all.total).toBe(3);

    const pending = await service.listLedgersForStaff(DEALER_201, { status: 'PENDING' });
    expect(pending.list.map((l) => l.id)).toEqual(['lPending']);
    expect(pending.total).toBe(1);
    expect(pending.list[0].shareBatchId).toBeNull();

    const inBatch = await service.listLedgersForStaff(DEALER_201, { status: 'IN_BATCH' });
    expect(inBatch.list.map((l) => l.id)).toEqual(['lInBatch']);
    expect(inBatch.total).toBe(1);
    expect(inBatch.list[0]).toMatchObject({
      shareSettleState: 'IN_BATCH',
      shareBatchId: 'bDraft',
      shareBatchNo: 'PB-DRAFT',
      status: 'PENDING',
    });

    const settled = await service.listLedgersForStaff(DEALER_201, { status: 'SETTLED' });
    expect(settled.list.map((l) => l.id)).toEqual(['lSettled']);
    expect(settled.total).toBe(1);
    expect(settled.list[0]).toMatchObject({
      shareSettleState: 'SETTLED',
      shareBatchId: 'bSettled',
      shareBatchNo: 'PB-SETTLED',
      status: 'SETTLED_OFFLINE',
    });
  });

  it('HQ：SETTLED=全部份额已结；IN_BATCH=有份额在批未结；PENDING=有未结份额（近似口径）', async () => {
    const { service } = buildStatusSetup();
    const settled = await service.listLedgersForStaff(staff({ scope: 'HQ' }), {
      status: 'SETTLED',
    });
    expect(settled.list.map((l) => l.id)).toEqual(['lSettled']);

    const inBatch = await service.listLedgersForStaff(staff({ scope: 'HQ' }), {
      status: 'IN_BATCH',
    });
    expect(inBatch.list.map((l) => l.id)).toEqual(['lInBatch']);

    const pending = await service.listLedgersForStaff(staff({ scope: 'HQ' }), {
      status: 'PENDING',
    });
    expect(pending.list.map((l) => l.id)).toEqual(['lInBatch', 'lPending']);
    expect(pending.list.every((l) => l.shareSettleState === null)).toBe(true);
    expect(pending.list.every((l) => l.shareBatchId === null)).toBe(true);
  });

  it('批次交接：STORE 份额在批时返回本店铺对应 batchId 与 batchNo', async () => {
    const { service } = setup({
      batches: [
        batchRow({
          id: 'bStore',
          batchNo: 'PB-STORE',
          beneficiaryType: 'STORE',
          beneficiaryKey: 'store1',
          status: 'INVOICED',
        }),
      ],
      ledgers: [ledgerRow({ id: 'l1', storeAmountFen: 500 })],
      items: [
        itemRow({
          id: 'i1',
          batchId: 'bStore',
          ledgerId: 'l1',
          beneficiaryType: 'STORE',
          beneficiaryKey: 'store1',
          amountFen: 500,
        }),
      ],
    });
    const res = await service.listLedgersForStaff(STORE_101, { status: 'IN_BATCH' });
    expect(res.list).toHaveLength(1);
    expect(res.list[0]).toMatchObject({
      viewerRole: 'STORE',
      viewerAmountFen: 500,
      shareSettleState: 'IN_BATCH',
      shareBatchId: 'bStore',
      shareBatchNo: 'PB-STORE',
    });
  });
});

describe('StaffSettlementService.listLedgersForStaff 分页、排序与汇总同源', () => {
  it('按 recordedAt desc, id desc 排序；内存分页返回 total/page/pageSize', async () => {
    const { service } = setup({
      ledgers: [
        ledgerRow({
          id: 'l1',
          orderId: 'o1',
          recordedAt: new Date('2026-12-20T00:00:00.000Z'),
        }),
        ledgerRow({
          id: 'l3',
          orderId: 'o3',
          recordedAt: new Date('2026-12-22T00:00:00.000Z'),
        }),
        ledgerRow({
          id: 'l2',
          orderId: 'o2',
          recordedAt: new Date('2026-12-22T00:00:00.000Z'),
        }),
        ledgerRow({
          id: 'l4',
          orderId: 'o4',
          recordedAt: new Date('2026-12-21T00:00:00.000Z'),
        }),
        ledgerRow({
          id: 'l5',
          orderId: 'o5',
          recordedAt: new Date('2026-12-19T00:00:00.000Z'),
        }),
      ],
    });

    const page1 = await service.listLedgersForStaff(DEALER_201, { page: 1, pageSize: 2 });
    expect(page1.total).toBe(5);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(2);
    expect(page1.list.map((l) => l.id)).toEqual(['l3', 'l2']);

    const page2 = await service.listLedgersForStaff(DEALER_201, { page: 2, pageSize: 2 });
    expect(page2.total).toBe(5);
    expect(page2.list.map((l) => l.id)).toEqual(['l4', 'l1']);

    const page3 = await service.listLedgersForStaff(DEALER_201, { page: 3, pageSize: 2 });
    expect(page3.list.map((l) => l.id)).toEqual(['l5']);

    const defaults = await service.listLedgersForStaff(DEALER_201, {});
    expect(defaults.page).toBe(1);
    expect(defaults.pageSize).toBe(20);
    expect(defaults.total).toBe(5);
  });

  it('summary 与 listBatchesForStaff 返回完全一致（同口径同数值）', async () => {
    const { service } = setup({
      batches: [
        batchRow({
          id: 'bDraft',
          batchNo: 'PB-DRAFT',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          status: 'DRAFT',
        }),
        batchRow({
          id: 'bSettled',
          batchNo: 'PB-SETTLED',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          status: 'SETTLED',
          settlementMethod: 'OFFLINE',
        }),
      ],
      ledgers: [
        ledgerRow({
          id: 'l1',
          orderId: 'o1',
          dealerAmountFen: 1000,
          recordedAt: new Date('2026-12-21T02:00:00.000Z'),
        }),
        ledgerRow({
          id: 'l2',
          orderId: 'o2',
          dealerAmountFen: 2000,
          recordedAt: new Date('2026-12-22T02:00:00.000Z'),
        }),
        ledgerRow({
          id: 'l3',
          orderId: 'o3',
          dealerAmountFen: 700,
          recordedAt: new Date('2026-12-23T02:00:00.000Z'),
        }),
      ],
      items: [
        itemRow({ id: 'i1', batchId: 'bDraft', ledgerId: 'l1', amountFen: 1000 }),
        itemRow({
          id: 'i2',
          batchId: 'bSettled',
          ledgerId: 'l2',
          amountFen: 2000,
          createdAt: new Date('2026-12-27T00:02:00.000Z'),
        }),
      ],
    });

    const ledgerRes = await service.listLedgersForStaff(DEALER_201, {});
    const batchRes = await service.listBatchesForStaff(DEALER_201, {});

    expect(ledgerRes.summary).toEqual(batchRes.summary);
    expect(ledgerRes.summary).toEqual({
      pendingAmountFen: 700,
      inBatchAmountFen: 1000,
      settledAmountFen: 2000,
      pendingOrderCount: 2,
    });
  });
});
