import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import { settlementRouter } from './settlement.router';
import {
  setProfitSharingBatchService,
  setProfitSharingExecutionService,
  setSettlementService,
} from '../../../trpc/trpc';
import { createCaller, createPrismaMock } from '../../../test/prisma-mock';

const READ_USER = { id: 'admin_1', permissions: ['settlement:read'], roles: [] };
const MANAGE_USER = { id: 'admin_2', permissions: ['settlement:manage'], roles: [] };

function makeExecutionMock() {
  return {
    getEngineStatus: vi.fn(() => ({ enabled: false })),
    listOrders: vi.fn(async () => ({ items: [], total: 0 })),
    getOrderById: vi.fn(async (id: string) => ({ id })),
    runScan: vi.fn(async () => ({ skipped: true })),
    queryOrderById: vi.fn(async (id: string) => ({ id })),
    retryOrderById: vi.fn(async (id: string) => ({ id })),
    listReturns: vi.fn(async () => ({ items: [], total: 0 })),
    createManualReturn: vi.fn(async (input: any) => ({ id: 'r1', ...input })),
    queryReturnById: vi.fn(async (id: string) => ({ id })),
    listBills: vi.fn(async () => ({ items: [], total: 0 })),
    runBillCheck: vi.fn(async (billDate?: string) => ({ billDate })),
  };
}

function makeBatchMock() {
  return {
    previewBatchCandidates: vi.fn(async () => ({ items: [], orderCount: 0, totalAmountFen: 0 })),
    createBatch: vi.fn(async (input: any) => ({ batch: { id: 'b1' }, items: [], ...input })),
    listBatches: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 })),
    getBatch: vi.fn(async (id: string) => ({ batch: { id }, items: [] })),
    updateBatchInvoice: vi.fn(async (input: any) => ({ id: input.id, ...input })),
    releaseBatch: vi.fn(async (input: any) => ({ batch: { id: input.id }, settledCount: 1 })),
    releaseBatches: vi.fn(async (input: any) => ({ batches: [], ledgerIds: [], scan: {} })),
    cancelBatch: vi.fn(async (input: any) => ({ id: input.id, status: 'CANCELLED' })),
    exportBatches: vi.fn(async () => ({ rows: [] })),
  };
}

function makeCaller(
  user: Record<string, unknown> | null,
  execution = makeExecutionMock(),
  batch = makeBatchMock(),
) {
  setProfitSharingExecutionService(execution as any);
  setSettlementService({} as any);
  setProfitSharingBatchService(batch as any);
  const { caller } = createCaller(settlementRouter, {
    prisma: createPrismaMock(),
    user,
    app: { get: vi.fn() },
  });
  return { caller, execution, batch };
}

async function trpcCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof TRPCError ? e.code : `not-TRPCError:${String(e)}`;
  }
  return 'no-error';
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('settlementRouter 第 3 步批 3A 执行引擎端点', () => {
  it('权限：未登录 401，无 settlement 权限 403，manage 端点 read 权限 403', async () => {
    expect(await trpcCode(makeCaller(null).caller.getProfitSharingEngineStatus())).toBe(
      'UNAUTHORIZED',
    );
    expect(
      await trpcCode(
        makeCaller({ id: 'x', permissions: [], roles: [] }).caller.listProfitSharingOrders({}),
      ),
    ).toBe('FORBIDDEN');
    const { caller } = makeCaller(READ_USER);
    expect(await trpcCode(caller.runProfitSharingScan())).toBe('FORBIDDEN');
    expect(await trpcCode(caller.createProfitSharingReturn({} as any))).toBe('FORBIDDEN');
    expect(await trpcCode(caller.runProfitSharingBillCheck({}))).toBe('FORBIDDEN');
  });

  it('read 端点委托引擎服务', async () => {
    const { caller, execution } = makeCaller(READ_USER);
    await caller.getProfitSharingEngineStatus();
    await caller.listProfitSharingOrders({ page: 1, pageSize: 20 });
    await caller.getProfitSharingOrder({ id: 'ps1' });
    await caller.listProfitSharingReturns({ page: 1, pageSize: 20 });
    await caller.listProfitSharingBills({ page: 1, pageSize: 20 });
    expect(execution.getEngineStatus).toHaveBeenCalledTimes(1);
    expect(execution.listOrders).toHaveBeenCalledWith({ page: 1, pageSize: 20 });
    expect(execution.getOrderById).toHaveBeenCalledWith('ps1');
    expect(execution.listReturns).toHaveBeenCalled();
    expect(execution.listBills).toHaveBeenCalled();
  });

  it('manage 端点委托引擎服务并校验入参', async () => {
    const { caller, execution } = makeCaller(MANAGE_USER);
    await caller.runProfitSharingScan();
    expect(execution.runScan).toHaveBeenCalledWith(expect.any(Date));
    await caller.queryProfitSharingOrder({ id: 'ps1' });
    expect(execution.queryOrderById).toHaveBeenCalledWith('ps1');
    await caller.retryProfitSharingOrder({ id: 'ps1' });
    expect(execution.retryOrderById).toHaveBeenCalledWith('ps1');
    await caller.createProfitSharingReturn({
      profitSharingOrderId: 'ps1',
      receiverAccount: '1900000111',
      amountFen: 100,
    });
    expect(execution.createManualReturn).toHaveBeenCalledWith({
      profitSharingOrderId: 'ps1',
      receiverAccount: '1900000111',
      amountFen: 100,
    });
    await caller.queryProfitSharingReturn({ id: 'r1' });
    expect(execution.queryReturnById).toHaveBeenCalledWith('r1');
    await caller.runProfitSharingBillCheck({ billDate: '2026-12-19' });
    expect(execution.runBillCheck).toHaveBeenCalledWith('2026-12-19', expect.any(Date));
    await expect(caller.queryProfitSharingOrder({ id: '' })).rejects.toBeTruthy();
  });
});

describe('settlementRouter 手动分账批次端点', () => {
  const previewInput = {
    beneficiaryType: 'DEALER' as const,
    beneficiaryKey: '201',
  };
  const createInput = {
    beneficiaryType: 'DEALER' as const,
    beneficiaryKey: '201',
  };
  const invoiceInput = {
    id: 'b1',
    invoiceNo: 'FP-001',
    invoiceAmountFen: 1000,
    invoicedAt: '2026-12-27T00:00:00.000Z',
    invoiceImageUrls: ['https://cdn.example.com/i.jpg'],
  };

  it('权限：未登录 401；read 可读不可写；manage 可写', async () => {
    expect(await trpcCode(makeCaller(null).caller.listSettlementBatches({}))).toBe('UNAUTHORIZED');
    expect(
      await trpcCode(
        makeCaller({ id: 'x', permissions: [], roles: [] }).caller.listSettlementBatches({}),
      ),
    ).toBe('FORBIDDEN');
    const { caller } = makeCaller(READ_USER);
    expect(await trpcCode(caller.createSettlementBatch(createInput))).toBe('FORBIDDEN');
    expect(await trpcCode(caller.updateSettlementBatchInvoice(invoiceInput))).toBe('FORBIDDEN');
    expect(await trpcCode(caller.releaseSettlementBatch({ id: 'b1', method: 'OFFLINE' }))).toBe(
      'FORBIDDEN',
    );
    expect(
      await trpcCode(caller.releaseSettlementBatches({ ids: ['b1'], method: 'WX_PROFIT_SHARING' })),
    ).toBe('FORBIDDEN');
    expect(await trpcCode(caller.cancelSettlementBatch({ id: 'b1' }))).toBe('FORBIDDEN');
  });

  it('read 端点委托 batch 服务', async () => {
    const { caller, batch } = makeCaller(READ_USER);
    await caller.previewSettlementBatchCandidates(previewInput);
    await caller.listSettlementBatches({ page: 1, pageSize: 10 });
    await caller.getSettlementBatch({ id: 'b1' });
    await caller.exportSettlementBatches({ status: 'DRAFT' });
    expect(batch.previewBatchCandidates).toHaveBeenCalledWith(previewInput);
    expect(batch.listBatches).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 10 }),
    );
    expect(batch.getBatch).toHaveBeenCalledWith('b1');
    expect(batch.exportBatches).toHaveBeenCalledWith(expect.objectContaining({ status: 'DRAFT' }));
  });

  it('manage 端点委托 batch 服务并透传操作人', async () => {
    const { caller, batch } = makeCaller({ ...MANAGE_USER, username: '运营小王' });
    const operator = { id: 'admin_2', name: '运营小王' };
    await caller.createSettlementBatch(createInput);
    expect(batch.createBatch).toHaveBeenCalledWith(createInput, operator);
    await caller.updateSettlementBatchInvoice(invoiceInput);
    expect(batch.updateBatchInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b1', invoiceNo: 'FP-001' }),
      operator,
    );
    await caller.releaseSettlementBatch({ id: 'b1', method: 'OFFLINE', settleNote: '打款' });
    expect(batch.releaseBatch).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b1', method: 'OFFLINE', settleNote: '打款' }),
      operator,
    );
    await caller.releaseSettlementBatches({ ids: ['b1'], method: 'WX_PROFIT_SHARING' });
    expect(batch.releaseBatches).toHaveBeenCalledWith(
      expect.objectContaining({ ids: ['b1'], method: 'WX_PROFIT_SHARING' }),
      operator,
    );
    await caller.cancelSettlementBatch({ id: 'b1', reason: '重复' });
    expect(batch.cancelBatch).toHaveBeenCalledWith({ id: 'b1', reason: '重复' }, operator);
  });
});
