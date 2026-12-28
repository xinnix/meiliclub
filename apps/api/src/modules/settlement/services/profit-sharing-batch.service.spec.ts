import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationException } from '../../../core/exceptions';
import { deriveLedgerShareStates, isLedgerFullySettled } from './profit-sharing-batch.helpers';
import { ProfitSharingBatchService, SETTLEMENT_BATCH_ERRORS } from './profit-sharing-batch.service';

const NOW = new Date('2026-12-27T04:00:00.000Z');

function matchCondition(value: any, cond: any): boolean {
  if (cond === null) return value === null || value === undefined;
  if (cond instanceof Date) return value instanceof Date && value?.getTime?.() === cond.getTime();
  if (Array.isArray(value) && cond?.array_contains) {
    return value.some((item) => JSON.stringify(item) === JSON.stringify(cond.array_contains));
  }
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    if ('in' in cond && !cond.in.includes(value)) return false;
    if ('not' in cond) {
      if (cond.not === null ? value === null || value === undefined : value === cond.not) {
        return false;
      }
    }
    if ('gt' in cond && !(value > cond.gt)) return false;
    if ('gte' in cond && !(value >= cond.gte)) return false;
    if ('lt' in cond && !(value < cond.lt)) return false;
    if ('lte' in cond && !(value <= cond.lte)) return false;
    if ('contains' in cond) {
      if (
        !String(value ?? '')
          .toLowerCase()
          .includes(String(cond.contains).toLowerCase())
      ) {
        return false;
      }
    }
    if ('startsWith' in cond) {
      if (!String(value ?? '').startsWith(String(cond.startsWith))) return false;
    }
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

function createTable(name: string, defaults: () => Record<string, any> = () => ({})) {
  const rows: any[] = [];
  let seq = 0;
  const table: any = {
    rows,
    findMany: vi.fn(async (args: any = {}) => {
      let out = rows.filter((r) => matchRow(r, args.where)).map((r) => ({ ...r }));
      const orderBy = args.orderBy;
      if (orderBy) {
        const keys = Array.isArray(orderBy) ? orderBy : [orderBy];
        out.sort((a, b) => {
          for (const ob of keys) {
            const [field, dir] = Object.entries(ob)[0] as [string, string];
            const av = a[field];
            const bv = b[field];
            if (av === bv) continue;
            const cmp = av > bv ? 1 : -1;
            return dir === 'desc' ? -cmp : cmp;
          }
          return 0;
        });
      }
      if (args.skip) out = out.slice(args.skip);
      if (args.take) out = out.slice(0, args.take);
      return out;
    }),
    findUnique: vi.fn(async (args: any) => {
      const found = rows.find((r) => matchRow(r, args.where));
      return found ? { ...found } : null;
    }),
    findFirst: vi.fn(async (args: any = {}) => {
      let out = rows.filter((r) => matchRow(r, args.where));
      if (args.orderBy) {
        const [field, dir] = Object.entries(
          Array.isArray(args.orderBy) ? args.orderBy[0] : args.orderBy,
        )[0] as [string, string];
        out = out.sort((a, b) => {
          const cmp = a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0;
          return dir === 'desc' ? -cmp : cmp;
        });
      }
      return out[0] ? { ...out[0] } : null;
    }),
    create: vi.fn(async (args: any) => {
      const row = { id: args.data.id ?? `${name}-${++seq}`, ...defaults(), ...args.data };
      rows.push(row);
      return { ...row };
    }),
    createMany: vi.fn(async (args: any) => {
      for (const data of args.data ?? []) {
        rows.push({ id: data.id ?? `${name}-${++seq}`, ...defaults(), ...data });
      }
      return { count: args.data?.length ?? 0 };
    }),
    update: vi.fn(async (args: any) => {
      const row = rows.find((r) => matchRow(r, args.where));
      if (!row) throw new Error(`${name} not found: ${JSON.stringify(args.where)}`);
      for (const [key, value] of Object.entries(args.data ?? {})) {
        if (
          value &&
          typeof value === 'object' &&
          !(value instanceof Date) &&
          !Array.isArray(value) &&
          'increment' in (value as any)
        ) {
          row[key] = (row[key] ?? 0) + (value as any).increment;
        } else {
          row[key] = value;
        }
      }
      return { ...row };
    }),
    updateMany: vi.fn(async (args: any) => {
      const targets = rows.filter((r) => matchRow(r, args.where));
      for (const row of targets) {
        for (const [key, value] of Object.entries(args.data ?? {})) row[key] = value;
      }
      return { count: targets.length };
    }),
    count: vi.fn(async (args: any = {}) => rows.filter((r) => matchRow(r, args.where)).length),
  };
  return table;
}

function ledgerRow(overrides: Record<string, any> = {}) {
  return {
    id: 'l1',
    orderId: 'o1',
    orderNo: 'WS202612270001',
    source: 'MINIAPP',
    payeeType: 'BRAND',
    calcBaseFen: 10000,
    dealerAmountFen: 1000,
    storeAmountFen: 500,
    beauticianAmountFen: 0,
    brandAmountFen: 8500,
    dealerExternalId: 201,
    storeExternalId: 101,
    beauticianExternalId: null,
    storeId: 'store1',
    dealerId: 'dl1',
    dealerMerchantId: null,
    storeMerchantId: null,
    status: 'PENDING',
    settledAt: null,
    settledBy: null,
    settleNote: null,
    recordedAt: new Date('2026-12-20T00:00:00.000Z'),
    updatedAt: new Date('2026-12-20T00:00:00.000Z'),
    ...overrides,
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
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function createHarness(
  opts: {
    ledgers?: any[];
    batches?: any[];
    items?: any[];
    orders?: any[];
    executionActive?: boolean;
  } = {},
) {
  const prisma: any = {
    profitSharingLedger: createTable('ledger', () => ({
      status: 'PENDING',
      settledAt: null,
      settledBy: null,
      settleNote: null,
    })),
    profitSharingBatch: createTable('batch', () => ({
      status: 'DRAFT',
      invoiceImageUrls: null,
      voucherImageUrls: null,
      createdAt: NOW,
      updatedAt: NOW,
    })),
    profitSharingBatchItem: createTable('item', () => ({
      removedAt: null,
      createdAt: NOW,
    })),
    profitSharingOrder: createTable('order'),
    dealer: createTable('dealer'),
    store: createTable('store'),
    storeStaff: createTable('storeStaff'),
    staffAccount: createTable('staffAccount'),
  };
  prisma.$transaction = vi.fn(async (fn: any) => fn(prisma));
  for (const l of opts.ledgers ?? []) prisma.profitSharingLedger.rows.push(l);
  for (const b of opts.batches ?? []) prisma.profitSharingBatch.rows.push(b);
  for (const i of opts.items ?? []) prisma.profitSharingBatchItem.rows.push(i);
  for (const o of opts.orders ?? []) prisma.profitSharingOrder.rows.push(o);
  const executionService: any = {
    isActive: vi.fn(() => opts.executionActive ?? true),
    executeReleasedLedgers: vi.fn(async () => ({ scanned: 1, requested: 1, failed: 0 })),
  };
  const service = new ProfitSharingBatchService(prisma, executionService);
  return { service, prisma, executionService };
}

const INVOICE = {
  invoiceNo: 'FP-001',
  invoiceAmountFen: 1000,
  invoicedAt: new Date('2026-12-27T00:00:00.000Z'),
  invoiceImageUrls: ['https://cdn.example.com/invoice-1.jpg'],
  invoiceRemark: '12 月服务费',
};

describe('ProfitSharingBatchService.previewBatchCandidates', () => {
  it('按受益方过滤：排除 VOID/零份额/他方/已占用/已取消批次；支持周期与关键词', async () => {
    const { service } = createHarness({
      ledgers: [
        ledgerRow({ id: 'l1', orderNo: 'WS-A', recordedAt: new Date('2026-12-01T00:00:00Z') }),
        ledgerRow({ id: 'l2', orderNo: 'WS-B', recordedAt: new Date('2026-12-02T00:00:00Z') }),
        ledgerRow({ id: 'l3', orderNo: 'WS-C', status: 'VOID' }),
        ledgerRow({ id: 'l4', orderNo: 'WS-D', dealerAmountFen: 0 }),
        ledgerRow({
          id: 'l5',
          orderNo: 'WS-E',
          dealerExternalId: 999,
          recordedAt: new Date('2026-12-02T00:00:00Z'),
        }),
        ledgerRow({ id: 'l6', orderNo: 'WS-F', recordedAt: new Date('2027-01-01T00:00:00Z') }),
      ],
      batches: [
        batchRow({ id: 'b1', status: 'INVOICED' }),
        batchRow({ id: 'b2', status: 'CANCELLED' }),
      ],
      items: [
        {
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l2',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
        {
          id: 'i2',
          batchId: 'b2',
          ledgerId: 'l1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });

    const res = await service.previewBatchCandidates({
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date('2026-12-03T00:00:00Z'),
    });
    expect(res.items.map((i) => i.ledgerId)).toEqual(['l1']);
    expect(res.orderCount).toBe(1);
    expect(res.totalAmountFen).toBe(1000);

    const keyword = await service.previewBatchCandidates({
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      keyword: 'WS-A',
    });
    expect(keyword.items.map((i) => i.ledgerId)).toEqual(['l1']);
  });

  it('非数字 dealerKey 返回空候选，STORE 支持 storeId 与 storeExternalId 两口径', async () => {
    const { service } = createHarness({
      ledgers: [
        ledgerRow({ id: 's1', storeId: 'store1', storeExternalId: 101 }),
        ledgerRow({ id: 's2', storeId: null, storeExternalId: 202 }),
      ],
    });
    const bad = await service.previewBatchCandidates({
      beneficiaryType: 'DEALER',
      beneficiaryKey: 'abc',
    });
    expect(bad.items).toEqual([]);
    const byStoreId = await service.previewBatchCandidates({
      beneficiaryType: 'STORE',
      beneficiaryKey: 'store1',
    });
    expect(byStoreId.items.map((i) => i.ledgerId)).toEqual(['s1']);
    expect(byStoreId.totalAmountFen).toBe(500);
    const byExt = await service.previewBatchCandidates({
      beneficiaryType: 'STORE',
      beneficiaryKey: '202',
    });
    expect(byExt.items.map((i) => i.ledgerId)).toEqual(['s2']);
  });
});

describe('ProfitSharingBatchService.createBatch', () => {
  // 批次号按真实时钟生成 PBYYYYMMDD-000N；冻结时间保证夹具/断言不随跨天腐烂
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('正常创建 DRAFT 批次 + 份额明细快照，生成 PBYYYYMMDD-000N 批次号', async () => {
    const { service, prisma } = createHarness({
      ledgers: [ledgerRow({ id: 'l1' }), ledgerRow({ id: 'l2', dealerAmountFen: 700 })],
      batches: [batchRow({ id: 'old', batchNo: 'PB20261227-0001' })],
    });
    const res = await service.createBatch(
      { beneficiaryType: 'DEALER', beneficiaryKey: '201' },
      { id: 'admin1', name: '管理员' },
    );
    expect(res.batch.status).toBe('DRAFT');
    expect(res.batch.batchNo).toBe('PB20261227-0002');
    expect(res.batch.orderCount).toBe(2);
    expect(res.batch.totalAmountFen).toBe(1700);
    expect(res.batch.createdById).toBe('admin1');
    expect(res.items.map((i) => i.amountFen).sort()).toEqual([1000, 700]);
    expect(prisma.profitSharingBatchItem.rows).toHaveLength(2);
  });

  it('勾选 ledgerIds：不属于该受益方 / VOID / 已被占用 → ValidationException', async () => {
    const { service } = createHarness({
      ledgers: [
        ledgerRow({ id: 'l1' }),
        ledgerRow({ id: 'l2', status: 'VOID' }),
        ledgerRow({ id: 'l3', dealerAmountFen: 0 }),
        ledgerRow({ id: 'l4' }),
      ],
      batches: [batchRow({ id: 'b1', status: 'DRAFT' })],
      items: [
        {
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l4',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });
    await expect(
      service.createBatch({
        beneficiaryType: 'DEALER',
        beneficiaryKey: '201',
        ledgerIds: ['missing'],
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      service.createBatch({
        beneficiaryType: 'DEALER',
        beneficiaryKey: '201',
        ledgerIds: ['l2'],
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      service.createBatch({
        beneficiaryType: 'DEALER',
        beneficiaryKey: '201',
        ledgerIds: ['l3'],
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    const occupiedErr = await service
      .createBatch({ beneficiaryType: 'DEALER', beneficiaryKey: '201', ledgerIds: ['l4'] })
      .catch((e) => e);
    expect(occupiedErr).toBeInstanceOf(ValidationException);
    expect(occupiedErr.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.SHARE_OCCUPIED);
  });

  it('批次号并发冲突（P2002 batch_no）自动重试生成下一个号', async () => {
    const { service, prisma } = createHarness({ ledgers: [ledgerRow()] });
    const originalCreate = prisma.profitSharingBatch.create;
    let first = true;
    prisma.profitSharingBatch.create = vi.fn(async (args: any) => {
      if (first) {
        first = false;
        throw { code: 'P2002', meta: { target: ['batch_no'] } };
      }
      return originalCreate(args);
    });
    const res = await service.createBatch({ beneficiaryType: 'DEALER', beneficiaryKey: '201' });
    expect(res.batch.batchNo).toBe('PB20261227-0002');
    expect(prisma.profitSharingBatch.create).toHaveBeenCalledTimes(2);
  });

  it('份额并发占用（partial unique 冲突 P2002 ledger_id/beneficiary_type）→ SHARE_OCCUPIED', async () => {
    const { service, prisma } = createHarness({ ledgers: [ledgerRow()] });
    prisma.profitSharingBatchItem.createMany = vi.fn(async () => {
      throw {
        code: 'P2002',
        meta: { target: ['ledger_id', 'beneficiary_type'] },
        message:
          'duplicate key value violates unique constraint "profit_sharing_batch_items_ledger_beneficiary_active_key"',
      };
    });
    const err = await service
      .createBatch({ beneficiaryType: 'DEALER', beneficiaryKey: '201' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ValidationException);
    expect(err.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.SHARE_OCCUPIED);
  });
});

describe('ProfitSharingBatchService.updateBatchInvoice', () => {
  it('DRAFT → INVOICED，记录发票字段与操作人；INVOICED 可再编辑', async () => {
    const { service } = createHarness({ batches: [batchRow({ id: 'b1' })] });
    const res = await service.updateBatchInvoice(
      { id: 'b1', ...INVOICE },
      { id: 'admin1', name: '管理员' },
    );
    expect(res.status).toBe('INVOICED');
    expect(res.invoiceNo).toBe('FP-001');
    expect(res.invoiceAmountFen).toBe(1000);
    expect(res.invoiceImageUrls).toEqual(['https://cdn.example.com/invoice-1.jpg']);
    expect(res.invoicedById).toBe('admin1');
    expect(res.invoicedByName).toBe('管理员');
    expect(res.invoicedAtSubmit).toBeTruthy();

    const again = await service.updateBatchInvoice(
      { id: 'b1', ...INVOICE, invoiceNo: 'FP-002' },
      { id: 'admin2' },
    );
    expect(again.invoiceNo).toBe('FP-002');
  });

  it('发票校验：缺发票号 / 金额<=0 / 图片 0 张或 >5 张 / 非法 URL 均拒绝', async () => {
    const { service } = createHarness({ batches: [batchRow({ id: 'b1' })] });
    await expect(
      service.updateBatchInvoice({ id: 'b1', ...INVOICE, invoiceNo: ' ' }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      service.updateBatchInvoice({ id: 'b1', ...INVOICE, invoiceAmountFen: 0 }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      service.updateBatchInvoice({ id: 'b1', ...INVOICE, invoiceImageUrls: [] }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      service.updateBatchInvoice({
        id: 'b1',
        ...INVOICE,
        invoiceImageUrls: Array.from({ length: 6 }, (_, i) => `https://x.com/${i}.jpg`),
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      service.updateBatchInvoice({ id: 'b1', ...INVOICE, invoiceImageUrls: ['ftp://bad'] }),
    ).rejects.toBeInstanceOf(ValidationException);
  });

  it('非 DRAFT/INVOICED 状态不可修改发票', async () => {
    const { service } = createHarness({
      batches: [batchRow({ id: 'b1', status: 'SETTLED' })],
    });
    await expect(service.updateBatchInvoice({ id: 'b1', ...INVOICE })).rejects.toBeInstanceOf(
      ValidationException,
    );
  });
});

describe('ProfitSharingBatchService.releaseBatch（线下 OBF）', () => {
  it('DEALER 批次缺发票拒绝；登记发票后 OFFLINE 放行 → SETTLED，记录结算人/时间/备注/凭证', async () => {
    const { service, prisma } = createHarness({
      ledgers: [ledgerRow({ id: 'l1', dealerAmountFen: 1000, storeAmountFen: 500 })],
      batches: [
        batchRow({
          id: 'b1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          invoiceNo: 'FP-001',
          invoiceAmountFen: 1000,
          invoicedAt: new Date('2026-12-26T00:00:00Z'),
          invoiceImageUrls: ['https://cdn.example.com/i.jpg'],
        }),
      ],
      items: [
        {
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });
    const res = await service.releaseBatch(
      {
        id: 'b1',
        method: 'OFFLINE',
        settleNote: '线下打款',
        voucherImageUrls: ['/uploads/voucher.jpg'],
      },
      { id: 'admin1' },
    );
    expect(res.batch.status).toBe('SETTLED');
    expect(res.batch.settlementMethod).toBe('OFFLINE');
    expect(res.batch.settledBy).toBe('admin1');
    expect(res.batch.settleNote).toBe('线下打款');
    expect(res.batch.voucherImageUrls).toEqual(['/uploads/voucher.jpg']);
    expect(res.batch.settledAt).toBeTruthy();
    expect(res.settledCount).toBe(1);
    // 该流水还有门店份额未结 → ledger 保持 PENDING
    expect(prisma.profitSharingLedger.rows[0].status).toBe('PENDING');
    expect(res.fullySettledLedgerCount).toBe(0);
  });

  it('BEAUTICIAN 批次允许无发票直接线下放行；全份额结清时 ledger 同步 SETTLED_OFFLINE', async () => {
    const { service, prisma } = createHarness({
      ledgers: [
        ledgerRow({
          id: 'l1',
          dealerAmountFen: 0,
          storeAmountFen: 0,
          beauticianAmountFen: 1000,
          beauticianExternalId: 301,
        }),
      ],
      batches: [
        batchRow({
          id: 'b1',
          beneficiaryType: 'BEAUTICIAN',
          beneficiaryKey: '301',
          totalAmountFen: 1000,
        }),
      ],
      items: [
        {
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l1',
          beneficiaryType: 'BEAUTICIAN',
          beneficiaryKey: '301',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });
    const res = await service.releaseBatch({ id: 'b1', method: 'OFFLINE' }, { id: 'admin1' });
    expect(res.batch.status).toBe('SETTLED');
    expect(res.fullySettledLedgerCount).toBe(1);
    expect(prisma.profitSharingLedger.rows[0].status).toBe('SETTLED_OFFLINE');
    expect(prisma.profitSharingLedger.rows[0].settledBy).toBe('admin1');
  });

  it('DEALER 批次缺发票 → INVOICE_REQUIRED；批次含 VOID 流水 → HAS_VOID_LEDGER', async () => {
    const { service } = createHarness({
      ledgers: [ledgerRow({ id: 'l1' })],
      batches: [batchRow({ id: 'b1' })],
      items: [
        {
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });
    const noInvoiceErr = await service
      .releaseBatch({ id: 'b1', method: 'OFFLINE' })
      .catch((e) => e);
    expect(noInvoiceErr).toBeInstanceOf(ValidationException);
    expect(noInvoiceErr.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.INVOICE_REQUIRED);

    const voidCtx = createHarness({
      ledgers: [ledgerRow({ id: 'l1', status: 'VOID' })],
      batches: [batchRow({ id: 'b1', status: 'INVOICED', ...INVOICE })],
      items: [
        {
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });
    const voidErr = await voidCtx.service
      .releaseBatch({ id: 'b1', method: 'OFFLINE' })
      .catch((e) => e);
    expect(voidErr).toBeInstanceOf(ValidationException);
    expect(voidErr.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.HAS_VOID_LEDGER);
  });

  it('method 非 OFFLINE 拒绝（微信需走 releaseBatches）', async () => {
    const { service } = createHarness({ batches: [batchRow({ id: 'b1' })] });
    await expect(
      service.releaseBatch({ id: 'b1', method: 'WX_PROFIT_SHARING' }),
    ).rejects.toBeInstanceOf(ValidationException);
  });
});

describe('ProfitSharingBatchService.releaseBatches（微信真实分账放行）', () => {
  function readyCtx(
    opts: {
      executionActive?: boolean;
      ledgers?: any[];
      extraBatches?: any[];
      extraItems?: any[];
    } = {},
  ) {
    return createHarness({
      executionActive: opts.executionActive ?? true,
      ledgers: opts.ledgers ?? [
        ledgerRow({ id: 'l1', dealerAmountFen: 1000, storeAmountFen: 500 }),
      ],
      batches: [
        batchRow({
          id: 'b-dealer',
          status: 'INVOICED',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          ...INVOICE,
        }),
        batchRow({
          id: 'b-store',
          status: 'INVOICED',
          beneficiaryType: 'STORE',
          beneficiaryKey: 'store1',
          ...INVOICE,
        }),
        ...(opts.extraBatches ?? []),
      ],
      items: [
        {
          id: 'i1',
          batchId: 'b-dealer',
          ledgerId: 'l1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
        {
          id: 'i2',
          batchId: 'b-store',
          ledgerId: 'l1',
          beneficiaryType: 'STORE',
          beneficiaryKey: 'store1',
          amountFen: 500,
          removedAt: null,
        },
        ...(opts.extraItems ?? []),
      ],
    });
  }

  it('引擎未激活（PROFIT_SHARING_ENABLED=false 或非 partner）→ WX_NOT_ACTIVE', async () => {
    const { service } = readyCtx({ executionActive: false });
    const err = await service
      .releaseBatches({ ids: ['b-dealer', 'b-store'], method: 'WX_PROFIT_SHARING' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ValidationException);
    expect(err.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.WX_NOT_ACTIVE);
  });

  it('美容师批次不可走微信；缺发票不可放行', async () => {
    const { service } = createHarness({
      batches: [
        batchRow({
          id: 'b-beauty',
          beneficiaryType: 'BEAUTICIAN',
          beneficiaryKey: '301',
          status: 'INVOICED',
          ...INVOICE,
        }),
        batchRow({ id: 'b-noinvoice', beneficiaryType: 'DEALER', beneficiaryKey: '201' }),
      ],
    });
    const beautyErr = await service
      .releaseBatches({ ids: ['b-beauty'], method: 'WX_PROFIT_SHARING' })
      .catch((e) => e);
    expect(beautyErr.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.WX_BEAUTICIAN_BATCH);
    const invoiceErr = await service
      .releaseBatches({ ids: ['b-noinvoice'], method: 'WX_PROFIT_SHARING' })
      .catch((e) => e);
    expect(invoiceErr.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.INVOICE_REQUIRED);
  });

  it('含美容师份额的流水拦截（BEAUTICIAN_OFFLINE_SETTLEMENT）', async () => {
    const { service } = createHarness({
      ledgers: [ledgerRow({ id: 'l1', beauticianAmountFen: 300, beauticianExternalId: 301 })],
      batches: [
        batchRow({
          id: 'b1',
          status: 'INVOICED',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          ...INVOICE,
        }),
      ],
      items: [
        {
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });
    const err = await service
      .releaseBatches({ ids: ['b1'], method: 'WX_PROFIT_SHARING' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ValidationException);
    expect(err.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.WX_BEAUTICIAN_SHARE);
  });

  it('覆盖不全：只放经销商批次、门店份额未结且不在批次 → COVERAGE_INCOMPLETE', async () => {
    const { service } = readyCtx();
    const err = await service
      .releaseBatches({ ids: ['b-dealer'], method: 'WX_PROFIT_SHARING' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ValidationException);
    expect(err.details?.errorCode).toBe(SETTLEMENT_BATCH_ERRORS.WX_COVERAGE_INCOMPLETE);
    expect(err.details?.violations?.[0]).toMatchObject({
      orderNo: 'WS202612270001',
      beneficiaryType: 'STORE',
    });
  });

  it('同单全部正数份额一起放行 → 批次 EXECUTING + WX_PROFIT_SHARING，并即时触发放行执行', async () => {
    const { service, prisma, executionService } = readyCtx();
    const res = await service.releaseBatches(
      { ids: ['b-dealer', 'b-store'], method: 'WX_PROFIT_SHARING', settleNote: '微信分账' },
      { id: 'admin1' },
    );
    expect(executionService.executeReleasedLedgers).toHaveBeenCalledWith(['l1'], expect.any(Date));
    expect(res.ledgerIds).toEqual(['l1']);
    const dealer = prisma.profitSharingBatch.rows.find((b: any) => b.id === 'b-dealer');
    const store = prisma.profitSharingBatch.rows.find((b: any) => b.id === 'b-store');
    expect(dealer.status).toBe('EXECUTING');
    expect(dealer.settlementMethod).toBe('WX_PROFIT_SHARING');
    expect(dealer.settledBy).toBe('admin1');
    expect(dealer.settleNote).toBe('微信分账');
    expect(store.status).toBe('EXECUTING');
    expect(res.batches.map((b: any) => b.status)).toEqual(['EXECUTING', 'EXECUTING']);
  });

  it('同单另一份额已线下结清时，单独放行本批次允许', async () => {
    const { service } = createHarness({
      ledgers: [ledgerRow({ id: 'l1', dealerAmountFen: 1000, storeAmountFen: 500 })],
      batches: [
        batchRow({
          id: 'b-store-done',
          status: 'SETTLED',
          settlementMethod: 'OFFLINE',
          beneficiaryType: 'STORE',
          beneficiaryKey: 'store1',
          ...INVOICE,
        }),
        batchRow({
          id: 'b-dealer',
          status: 'INVOICED',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          ...INVOICE,
        }),
      ],
      items: [
        {
          id: 'i1',
          batchId: 'b-store-done',
          ledgerId: 'l1',
          beneficiaryType: 'STORE',
          beneficiaryKey: 'store1',
          amountFen: 500,
          removedAt: null,
        },
        {
          id: 'i2',
          batchId: 'b-dealer',
          ledgerId: 'l1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });
    const res = await service.releaseBatches(
      { ids: ['b-dealer'], method: 'WX_PROFIT_SHARING' },
      { id: 'admin1' },
    );
    expect(res.batches[0].status).toBe('EXECUTING');
  });

  it('method 非 WX_PROFIT_SHARING 拒绝', async () => {
    const { service } = readyCtx();
    await expect(
      service.releaseBatches({ ids: ['b-dealer'], method: 'OFFLINE' }),
    ).rejects.toBeInstanceOf(ValidationException);
  });
});

describe('ProfitSharingBatchService.cancelBatch', () => {
  it('DRAFT/INVOICED → CANCELLED，明细置 removedAt 释放份额；EXECUTING 拒绝', async () => {
    const { service, prisma } = createHarness({
      batches: [
        batchRow({ id: 'b1', status: 'INVOICED' }),
        batchRow({ id: 'b2', status: 'EXECUTING' }),
      ],
      items: [
        {
          id: 'i1',
          batchId: 'b1',
          ledgerId: 'l1',
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          amountFen: 1000,
          removedAt: null,
        },
      ],
    });
    const res = await service.cancelBatch({ id: 'b1', reason: '受益方变更' }, { id: 'admin1' });
    expect(res.status).toBe('CANCELLED');
    const item = prisma.profitSharingBatchItem.rows.find((i: any) => i.id === 'i1');
    expect(item.removedAt).toBeInstanceOf(Date);
    expect(item.removedById).toBe('admin1');
    await expect(service.cancelBatch({ id: 'b2' }, { id: 'admin1' })).rejects.toBeInstanceOf(
      ValidationException,
    );
  });
});

describe('按受益方派生结算状态（deriveLedgerShareStates）', () => {
  const items = (statuses: Record<string, string>, settlementMethod = 'OFFLINE') =>
    Object.entries(statuses).map(([type, status], idx) => ({
      ledgerId: 'l1',
      beneficiaryType: type,
      removedAt: null,
      batch: { id: `b${idx}`, batchNo: `PB-${type}`, status, settlementMethod },
    }));

  it('VOID 流水三方均 VOID；DRAFT/INVOICED → IN_BATCH；SETTLED → SETTLED', () => {
    const voidStates = deriveLedgerShareStates(
      ledgerRow({ status: 'VOID' }) as any,
      items({ DEALER: 'DRAFT' }),
    );
    expect(voidStates.dealerSettleState).toBe('VOID');
    expect(voidStates.storeSettleState).toBe('VOID');
    expect(voidStates.dealerBatchNo).toBeNull();

    const draftStates = deriveLedgerShareStates(ledgerRow() as any, items({ DEALER: 'INVOICED' }));
    expect(draftStates.dealerSettleState).toBe('IN_BATCH');
    expect(draftStates.dealerBatchNo).toBe('PB-DEALER');
    expect(draftStates.storeSettleState).toBe('PENDING');

    const settled = deriveLedgerShareStates(ledgerRow() as any, items({ DEALER: 'SETTLED' }));
    expect(settled.dealerSettleState).toBe('SETTLED');
    expect(isLedgerFullySettled(ledgerRow() as any, settled)).toBe(false);
  });

  it('EXECUTING 微信批次：执行记录 FINISHED → 已结；否则 IN_BATCH；PARTIAL_FAILED 同理', () => {
    const wxItems = items({ DEALER: 'EXECUTING' }, 'WX_PROFIT_SHARING');
    const pending = deriveLedgerShareStates(
      ledgerRow() as any,
      wxItems,
      new Map([['o1', 'REQUESTED']]),
    );
    expect(pending.dealerSettleState).toBe('IN_BATCH');
    const finished = deriveLedgerShareStates(
      ledgerRow() as any,
      wxItems,
      new Map([['o1', 'FINISHED']]),
    );
    expect(finished.dealerSettleState).toBe('SETTLED');
    const failed = deriveLedgerShareStates(
      ledgerRow() as any,
      items({ DEALER: 'PARTIAL_FAILED' }, 'WX_PROFIT_SHARING'),
      new Map([['o1', 'FAILED']]),
    );
    expect(failed.dealerSettleState).toBe('IN_BATCH');
  });

  it('取消批次/已移除明细不占用；旧数据 SETTLED_OFFLINE 无任何明细回退 SETTLED，有部分明细则其余份额待结', () => {
    const cancelled = deriveLedgerShareStates(ledgerRow() as any, [
      {
        ledgerId: 'l1',
        beneficiaryType: 'DEALER',
        removedAt: null,
        batch: { id: 'b', batchNo: 'PB-X', status: 'CANCELLED' },
      },
    ]);
    expect(cancelled.dealerSettleState).toBe('PENDING');

    const legacy = deriveLedgerShareStates(ledgerRow({ status: 'SETTLED_OFFLINE' }) as any, []);
    expect(legacy.dealerSettleState).toBe('SETTLED');
    expect(legacy.storeSettleState).toBe('SETTLED');

    const partialLegacy = deriveLedgerShareStates(
      ledgerRow({ status: 'SETTLED_OFFLINE' }) as any,
      items({ DEALER: 'SETTLED' }),
    );
    expect(partialLegacy.dealerSettleState).toBe('SETTLED');
    expect(partialLegacy.storeSettleState).toBe('PENDING');
  });

  it('全正数份额已结时 isLedgerFullySettled=true（零金额份额不参与）', () => {
    const ledger = ledgerRow({
      dealerAmountFen: 1000,
      storeAmountFen: 500,
      beauticianAmountFen: 0,
    });
    const states = deriveLedgerShareStates(
      ledger as any,
      [
        ...items({ DEALER: 'SETTLED' }),
        {
          ledgerId: 'l1',
          beneficiaryType: 'STORE',
          removedAt: null,
          batch: {
            id: 'b2',
            batchNo: 'PB-STORE',
            status: 'EXECUTING',
            settlementMethod: 'WX_PROFIT_SHARING',
          },
        },
      ],
      new Map([['o1', 'FINISHED']]),
    );
    expect(isLedgerFullySettled(ledger as any, states)).toBe(true);
  });
});
