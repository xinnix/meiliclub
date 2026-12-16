import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import { settlementRouter } from './settlement.router';
import { setProfitSharingExecutionService, setSettlementService } from '../../../trpc/trpc';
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

function makeCaller(user: Record<string, unknown> | null, execution = makeExecutionMock()) {
  setProfitSharingExecutionService(execution as any);
  setSettlementService({} as any);
  const { caller } = createCaller(settlementRouter, {
    prisma: createPrismaMock(),
    user,
    app: { get: vi.fn() },
  });
  return { caller, execution };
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
