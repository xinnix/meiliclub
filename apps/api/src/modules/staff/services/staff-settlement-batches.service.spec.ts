import { describe, expect, it, vi } from 'vitest';
import type { StaffIdentity } from '../staff.tokens';
import { ForbiddenBusinessException, ValidationException } from '../../../core/exceptions';
import { StaffSettlementService, STAFF_SETTLEMENT_ERRORS } from './staff-settlement.service';

function matchCondition(value: any, cond: any): boolean {
  if (cond === null) return value === null || value === undefined;
  if (Array.isArray(value) && cond?.array_contains) {
    return value.some((item) => JSON.stringify(item) === JSON.stringify(cond.array_contains));
  }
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
    update: vi.fn(async (args: any) => {
      const row = rows.find((r) => matchRow(r, args.where));
      if (!row) throw new Error('row not found');
      Object.assign(row, args.data);
      return { ...row };
    }),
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
    profitSharingLedger: table(opts.ledgers ?? [ledgerRow()]),
    profitSharingOrder: table(opts.orders ?? []),
    dealer: {
      findUnique: vi.fn(async () => ({ name: '华东经销商' })),
    },
    store: {
      findUnique: vi.fn(async () => ({ name: '滨江店' })),
    },
    storeStaff: {
      findUnique: vi.fn(async (args: any) => {
        if (args.select?.name) return null;
        return opts.storeStaff === undefined ? { storeId: 'store1' } : opts.storeStaff;
      }),
    },
    staffAccount: {
      findUnique: vi.fn(async () => ({ identities: opts.staffAccountIdentities ?? [] })),
    },
  };
  return { service: new StaffSettlementService(prisma), prisma };
}

const INVOICE = {
  invoiceNo: 'FP-001',
  invoiceAmountFen: 1000,
  invoicedAt: '2026-12-27T00:00:00.000Z',
  invoiceImageUrls: ['https://cdn.example.com/inv.jpg'],
  invoiceRemark: '月结',
};

describe('StaffSettlementService 批次列表范围与汇总', () => {
  it('HQ：可看全部，可按 beneficiaryType 过滤', async () => {
    const { service, prisma } = setup({
      batches: [
        batchRow({ id: 'b1', beneficiaryType: 'DEALER', beneficiaryKey: '201' }),
        batchRow({ id: 'b2', beneficiaryType: 'STORE', beneficiaryKey: 'store1', batchNo: 'PB-2' }),
      ],
    });
    const res = await service.listBatchesForStaff(staff({ scope: 'HQ' }), {
      page: 1,
      pageSize: 20,
    });
    expect(res.list.map((b: any) => b.id)).toEqual(['b1', 'b2']);
    expect(res.total).toBe(2);
    const filtered = await service.listBatchesForStaff(staff({ scope: 'HQ' }), {
      beneficiaryType: 'STORE',
    });
    expect(filtered.list.map((b: any) => b.id)).toEqual(['b2']);
    expect(prisma.profitSharingBatch.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { beneficiaryType: 'STORE' } }),
    );
  });

  it('DEALER：仅本人受益方批次；汇总按份额状态统计待结/在批/已结', async () => {
    const { service, prisma } = setup({
      batches: [
        batchRow({ id: 'b1', beneficiaryType: 'DEALER', beneficiaryKey: '201', status: 'DRAFT' }),
        batchRow({ id: 'b2', beneficiaryType: 'DEALER', beneficiaryKey: '999', batchNo: 'PB-2' }),
        batchRow({ id: 'b3', beneficiaryType: 'STORE', beneficiaryKey: '201', batchNo: 'PB-3' }),
      ],
      ledgers: [
        ledgerRow({ id: 'l1', dealerAmountFen: 1000, dealerExternalId: 201, status: 'PENDING' }),
        ledgerRow({
          id: 'l2',
          orderId: 'o2',
          dealerAmountFen: 2000,
          dealerExternalId: 201,
          status: 'SETTLED_OFFLINE',
        }),
        ledgerRow({
          id: 'l3',
          orderId: 'o3',
          dealerAmountFen: 700,
          dealerExternalId: 201,
          status: 'PENDING',
        }),
      ],
      items: [itemRow({ id: 'i1', batchId: 'b1', ledgerId: 'l1', amountFen: 1000 })],
    });
    const res = await service.listBatchesForStaff(staff({ scope: 'DEALER', dealerId: 201 }), {
      page: 1,
      pageSize: 20,
    });
    expect(res.list.map((b: any) => b.id)).toEqual(['b1']);
    expect(res.total).toBe(1);
    expect(prisma.profitSharingBatch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { beneficiaryType: 'DEALER', beneficiaryKey: { in: ['201'] } },
      }),
    );
    expect(res.summary).toEqual({
      pendingAmountFen: 700,
      inBatchAmountFen: 1000,
      settledAmountFen: 2000,
      pendingOrderCount: 2,
    });
  });

  it('STORE：合并 staff.dealerId 与 StoreStaff 配对 storeId 两个 key', async () => {
    const { service, prisma } = setup({
      batches: [
        batchRow({ id: 'b1', beneficiaryType: 'STORE', beneficiaryKey: 'store1' }),
        batchRow({ id: 'b2', beneficiaryType: 'STORE', beneficiaryKey: '101', batchNo: 'PB-2' }),
        batchRow({ id: 'b3', beneficiaryType: 'STORE', beneficiaryKey: 'other', batchNo: 'PB-3' }),
      ],
      ledgers: [ledgerRow({ id: 'l1', storeId: 'store1', storeExternalId: 101 })],
      items: [
        itemRow({
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l1',
          beneficiaryType: 'STORE',
          beneficiaryKey: 'store1',
          amountFen: 500,
        }),
      ],
    });
    const res = await service.listBatchesForStaff(
      staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 }),
      {},
    );
    expect(res.list.map((b: any) => b.id).sort()).toEqual(['b1', 'b2']);
    expect(prisma.profitSharingBatch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          beneficiaryType: 'STORE',
          beneficiaryKey: { in: expect.arrayContaining(['store1', '101']) },
        },
      }),
    );
    expect(res.summary.inBatchAmountFen).toBe(500);
    expect(res.summary.pendingAmountFen).toBe(0);
  });

  it('SELF+expert：按 staffExtId 与 identities expert extId 合并范围；无 expert → 403；未知 scope → 403', async () => {
    const setup1 = setup({
      batches: [
        batchRow({
          id: 'b1',
          beneficiaryType: 'BEAUTICIAN',
          beneficiaryKey: '11',
          batchNo: 'PB-1',
        }),
        batchRow({
          id: 'b2',
          beneficiaryType: 'BEAUTICIAN',
          beneficiaryKey: '301',
          batchNo: 'PB-2',
        }),
        batchRow({
          id: 'b3',
          beneficiaryType: 'BEAUTICIAN',
          beneficiaryKey: '999',
          batchNo: 'PB-3',
        }),
      ],
      ledgers: [],
      staffAccountIdentities: [
        { type: 'expert', extId: 301 },
        { type: 'guide', extId: 11 },
      ],
    });
    const res = await setup1.service.listBatchesForStaff(
      staff({ scope: 'SELF', staffExtId: 11, identities: ['expert'] }),
      {},
    );
    expect(res.list.map((b: any) => b.id).sort()).toEqual(['b1', 'b2']);

    const noExpert = setup();
    await expect(
      noExpert.service.listBatchesForStaff(
        staff({ scope: 'SELF', staffExtId: 11, identities: [] }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);

    const unknown = setup();
    await expect(
      unknown.service.listBatchesForStaff(staff({ scope: 'BRAND' as any })),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
  });
});

describe('StaffSettlementService 批次详情/发票权限', () => {
  it('getBatchForStaff：404 / 越权 403 / 本人范围返回详情', async () => {
    const { service } = setup({
      batches: [
        batchRow({ id: 'b1', beneficiaryType: 'DEALER', beneficiaryKey: '201' }),
        batchRow({ id: 'b2', beneficiaryType: 'DEALER', beneficiaryKey: '202', batchNo: 'PB-2' }),
      ],
      items: [itemRow({ id: 'i1', batchId: 'b1', ledgerId: 'l1' })],
      ledgers: [ledgerRow({ id: 'l1' })],
    });
    const missing = await service.getBatchForStaff(staff(), 'missing').catch((e) => e);
    expect(missing.getStatus()).toBe(404);

    await expect(
      service.getBatchForStaff(staff({ scope: 'DEALER', dealerId: 201 }), 'b2'),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);

    const detail = await service.getBatchForStaff(staff({ scope: 'DEALER', dealerId: 201 }), 'b1');
    expect(detail.batch.id).toBe('b1');
    expect(detail.items).toHaveLength(1);
    expect(detail.items[0]).toMatchObject({
      ledgerId: 'l1',
      orderNo: 'WS20261227A',
      amountFen: 1000,
    });
  });

  it('submitBatchInvoiceForStaff：DEALER 本人 DRAFT 批次提交成功 → INVOICED，记录提交人', async () => {
    const { service, prisma } = setup({
      batches: [batchRow({ id: 'b1', beneficiaryType: 'DEALER', beneficiaryKey: '201' })],
      items: [itemRow({ id: 'i1', batchId: 'b1', ledgerId: 'l1' })],
      ledgers: [ledgerRow()],
    });
    const res = await service.submitBatchInvoiceForStaff(
      staff({ scope: 'DEALER', dealerId: 201 }),
      'b1',
      INVOICE,
    );
    expect(res.status).toBe('INVOICED');
    expect(res.invoiceNo).toBe('FP-001');
    expect(res.invoicedById).toBe('acc1');
    expect(res.invoicedByName).toBe('测试员工');
    expect(prisma.profitSharingBatch.rows[0].status).toBe('INVOICED');
  });

  it('submitBatchInvoiceForStaff：STORE 本人批次可提交；非本人 403；非 DRAFT 拒绝；HQ/SELF 403', async () => {
    const { service } = setup({
      batches: [
        batchRow({ id: 'b-store', beneficiaryType: 'STORE', beneficiaryKey: 'store1' }),
        batchRow({
          id: 'b-invoiced',
          beneficiaryType: 'STORE',
          beneficiaryKey: 'store1',
          status: 'INVOICED',
          batchNo: 'PB-2',
        }),
      ],
      items: [],
      ledgers: [],
    });
    const storeStaff = staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 });
    const ok = await service.submitBatchInvoiceForStaff(storeStaff, 'b-store', INVOICE);
    expect(ok.status).toBe('INVOICED');

    const otherStore = setup({
      batches: [batchRow({ id: 'b1', beneficiaryType: 'STORE', beneficiaryKey: 'other-store' })],
    });
    await expect(
      otherStore.service.submitBatchInvoiceForStaff(storeStaff, 'b1', INVOICE),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);

    const err = await service
      .submitBatchInvoiceForStaff(storeStaff, 'b-invoiced', INVOICE)
      .catch((e) => e);
    expect(err).toBeInstanceOf(ValidationException);
    expect(err.details?.errorCode).toBe(STAFF_SETTLEMENT_ERRORS.BATCH_NOT_DRAFT);

    await expect(
      service.submitBatchInvoiceForStaff(staff({ scope: 'HQ' }), 'b-store', INVOICE),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
    await expect(
      service.submitBatchInvoiceForStaff(
        staff({ scope: 'SELF', staffExtId: 11, identities: ['expert'] }),
        'b-store',
        INVOICE,
      ),
    ).rejects.toBeInstanceOf(ForbiddenBusinessException);
  });

  it('submitBatchInvoiceForStaff：非法入参（无图片/金额非正）→ ValidationException', async () => {
    const { service } = setup({
      batches: [batchRow({ id: 'b1', beneficiaryType: 'DEALER', beneficiaryKey: '201' })],
    });
    const dealer = staff({ scope: 'DEALER', dealerId: 201 });
    await expect(
      service.submitBatchInvoiceForStaff(dealer, 'b1', { ...INVOICE, invoiceImageUrls: [] }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      service.submitBatchInvoiceForStaff(dealer, 'b1', { ...INVOICE, invoiceAmountFen: 0 }),
    ).rejects.toBeInstanceOf(ValidationException);
  });
});

describe('StaffSettlementService 流水详情派生份额状态', () => {
  it('经销商视角：EXECUTING 微信批次 + 执行 FINISHED → SETTLED；门店未入批仍 PENDING', async () => {
    const { service } = setup({
      batches: [
        batchRow({
          id: 'b1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          batchNo: 'PB-WX',
          status: 'EXECUTING',
          settlementMethod: 'WX_PROFIT_SHARING',
        }),
      ],
      items: [itemRow({ id: 'i1', batchId: 'b1', ledgerId: 'l1', amountFen: 1000 })],
      ledgers: [ledgerRow({ status: 'PENDING' })],
      orders: [{ orderId: 'o1', status: 'FINISHED' }],
    });
    const dealerView = await service.getLedgerDetailForStaff(
      staff({ scope: 'DEALER', dealerId: 201 }),
      'l1',
    );
    expect(dealerView.shareSettleState).toBe('SETTLED');
    expect(dealerView.shareBatchNo).toBe('PB-WX');
    expect(dealerView.status).toBe('SETTLED_OFFLINE');

    const storeView = await service.getLedgerDetailForStaff(
      staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 }),
      'l1',
    );
    expect(storeView.shareSettleState).toBe('PENDING');
    expect(storeView.shareBatchNo).toBeNull();
    expect(storeView.status).toBe('PENDING');

    const hqView = await service.getLedgerDetailForStaff(staff({ scope: 'HQ' }), 'l1');
    expect(hqView.shareSettleState).toBeNull();
    expect(hqView.status).toBe('PENDING');
  });

  it('旧数据 SETTLED_OFFLINE 部分回填：已回填经销商份额 SETTLED，未回填门店份额 PENDING', async () => {
    const { service } = setup({
      batches: [
        batchRow({
          id: 'b-legacy',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          batchNo: 'PB20261227-LABC',
          status: 'SETTLED',
          settlementMethod: 'OFFLINE',
        }),
      ],
      items: [itemRow({ id: 'i1', batchId: 'b-legacy', ledgerId: 'l1', amountFen: 1000 })],
      ledgers: [ledgerRow({ status: 'SETTLED_OFFLINE' })],
    });
    const storeView = await service.getLedgerDetailForStaff(
      staff({ scope: 'STORE', dealerId: 101, staffExtId: 11 }),
      'l1',
    );
    expect(storeView.shareSettleState).toBe('PENDING');
    expect(storeView.status).toBe('PENDING');

    const dealerView = await service.getLedgerDetailForStaff(
      staff({ scope: 'DEALER', dealerId: 201 }),
      'l1',
    );
    expect(dealerView.shareSettleState).toBe('SETTLED');
    expect(dealerView.status).toBe('SETTLED_OFFLINE');
  });

  it('VOID 流水：三方份额 VOID，兼容 status=VOID', async () => {
    const { service } = setup({
      ledgers: [ledgerRow({ status: 'VOID' })],
      items: [],
      batches: [],
    });
    const hq = await service.getLedgerDetailForStaff(staff(), 'l1');
    expect(hq.status).toBe('VOID');
    expect(hq.shareSettleState).toBeNull();
  });
});
