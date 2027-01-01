import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MasterDataGuardService } from '../../masterdata/master-data-guard.service';
import { setMasterDataGuardService } from '../../../trpc/trpc';
import { storeRouter } from './store.router';

function setModes(values: Record<string, string>) {
  const settings: any = { get: (key: string) => values[key] };
  setMasterDataGuardService(new MasterDataGuardService(settings));
}

function createCaller(storeOverrides: Record<string, any> = {}) {
  const store = {
    findUnique: vi.fn(async () => null as any),
    findMany: vi.fn(async () => [] as any[]),
    count: vi.fn(async () => 0),
    create: vi.fn(async (args: any) => ({ id: 'created', ...args.data })),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    updateMany: vi.fn(async () => ({ count: 1 })),
    ...storeOverrides,
  };
  const prisma: any = { store };
  const caller = storeRouter.createCaller({
    prisma,
    user: {
      id: 'admin1',
      permissions: ['store:read', 'store:create', 'store:update', 'store:delete'],
      roles: [],
    },
  } as any);
  return { caller, prisma, store };
}

const expectReadonly = (promise: Promise<unknown>, details: Record<string, unknown>) =>
  expect(promise).rejects.toMatchObject({
    code: 'CONFLICT',
    message: expect.stringContaining('该数据由上游 Mono 主数据同步维护，后台只读'),
    cause: {
      errorCode: 'MASTER_DATA_READONLY',
      details: expect.objectContaining(details),
    },
  });

beforeEach(() => {
  setModes({ MASTER_DATA_SOURCE: 'LOCAL' });
});

describe('store 主数据写保护（STORE_DEALER）', () => {
  it('LOCAL：同步门店可更新/删除/批量删除，零额外查询行为不变', async () => {
    const { caller, store } = createCaller({
      findUnique: vi.fn(async () => ({ externalId: 9001 })),
    });
    await caller.update({ id: 's1', data: { name: '改' } });
    await caller.delete({ id: 's1' });
    await caller.deleteMany({ ids: ['s1'] });

    expect(store.findMany).not.toHaveBeenCalled();
    expect(store.update).toHaveBeenCalledTimes(2);
    expect(store.updateMany).toHaveBeenCalledTimes(1);
  });

  it('MONO：同步门店（externalId != null）更新被拒绝，错误码 MASTER_DATA_READONLY（409）', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, store } = createCaller({
      findUnique: vi.fn(async () => ({ externalId: 9001 })),
    });
    await expectReadonly(caller.update({ id: 's1', data: { name: '改' } }), {
      domain: 'STORE_DEALER',
      action: 'update',
    });
    expect(store.update).not.toHaveBeenCalled();
  });

  it('MONO：同步门店删除被拒绝', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, store } = createCaller({
      findUnique: vi.fn(async () => ({ externalId: 9001 })),
    });
    await expectReadonly(caller.delete({ id: 's1' }), { domain: 'STORE_DEALER', action: 'delete' });
    expect(store.update).not.toHaveBeenCalled();
  });

  it('MONO：本地手工门店（externalId 为空）更新/删除放行，create 放行', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, store } = createCaller({
      findUnique: vi.fn(async () => ({ externalId: null })),
    });
    await caller.update({ id: 'local1', data: { name: '改' } });
    await caller.delete({ id: 'local1' });
    await caller.create({ data: { name: '新门店' } });

    expect(store.update).toHaveBeenCalledTimes(2);
    expect(store.create).toHaveBeenCalledTimes(1);
  });

  it('MONO：deleteMany 含同步行整体拒绝并列出冲突 id；全本地行放行', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, store } = createCaller({
      findMany: vi.fn(async () => [{ id: 's1' }]),
    });
    await expectReadonly(caller.deleteMany({ ids: ['s1', 's2'] }), {
      domain: 'STORE_DEALER',
      action: 'deleteMany',
      conflictIds: ['s1'],
    });
    expect(store.updateMany).not.toHaveBeenCalled();

    store.findMany.mockResolvedValueOnce([]);
    await caller.deleteMany({ ids: ['local1', 'local2'] });
    expect(store.updateMany).toHaveBeenCalledTimes(1);
  });

  it('分域覆盖：总模式 MONO 但 STORE_DEALER 显式 LOCAL 时同步门店可编辑', async () => {
    setModes({
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_STORE_DEALER: 'LOCAL',
    });
    const { caller, store } = createCaller({
      findUnique: vi.fn(async () => ({ externalId: 9001 })),
    });
    await caller.update({ id: 's1', data: { name: '改' } });
    expect(store.update).toHaveBeenCalledTimes(1);
  });
});
