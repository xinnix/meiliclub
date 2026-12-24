import { afterEach, describe, expect, it, vi } from 'vitest';
import { acquisitionLinkRouter } from './acquisition-link.router';
import { setAcquisitionLinkService } from '../../../trpc/trpc';

const ALL_PERMS = [
  'acquisitionlink:read',
  'acquisitionlink:create',
  'acquisitionlink:update',
  'acquisitionlink:delete',
];

function makeService() {
  return {
    listLinks: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 10, totalPages: 0 })),
    getOne: vi.fn(async () => ({ id: 'al1', attributedUrl: 'x' })),
    createLink: vi.fn(async (input: any, adminId?: string) => ({ id: 'al1', ...input, adminId })),
    updateLink: vi.fn(async (id: string, input: any, adminId?: string) => ({
      id,
      ...input,
      adminId,
    })),
    removeLink: vi.fn(async (id: string, adminId?: string) => ({ id, status: 'DELETED', adminId })),
    customers: vi.fn(async () => ({ list: [], nextCursor: null })),
    statistic: vi.fn(async () => ({ clickLinkCustomerCnt: 1, newCustomerCnt: 2 })),
    quota: vi.fn(async () => ({ total: 100, balance: 18, quotaList: [] })),
    syncList: vi.fn(async () => ({
      remoteCount: 1,
      updated: 1,
      failed: 0,
      markedDeleted: 0,
      untrackedRemote: 0,
    })),
  };
}

function createCaller(permissions: string[], prisma: any = {}) {
  return acquisitionLinkRouter.createCaller({
    prisma,
    user: { id: 'admin1', permissions, roles: [] },
  } as any);
}

describe('acquisitionLinkRouter', () => {
  afterEach(() => setAcquisitionLinkService(null as any));

  it('权限守卫：缺对应权限时 FORBIDDEN', async () => {
    setAcquisitionLinkService(makeService() as any);
    const caller = createCaller([]);
    await expect(caller.getMany({})).rejects.toThrow(/Missing permission: acquisitionlink:read/);
    await expect(caller.create({ linkName: 'x' } as any)).rejects.toThrow(
      /Missing permission: acquisitionlink:create/,
    );
    await expect(caller.delete({ id: 'al1' })).rejects.toThrow(
      /Missing permission: acquisitionlink:delete/,
    );
  });

  it('getMany / list 走同一服务契约', async () => {
    const service = makeService();
    setAcquisitionLinkService(service as any);
    const caller = createCaller(ALL_PERMS);
    await caller.getMany({ page: 1, limit: 20, search: '活动', status: 'ACTIVE' });
    await caller.list({ page: 2, limit: 10 });
    expect(service.listLinks).toHaveBeenNthCalledWith(1, {
      page: 1,
      pageSize: 20,
      search: '活动',
      status: 'ACTIVE',
      where: undefined,
      orderBy: undefined,
    });
    expect(service.listLinks).toHaveBeenNthCalledWith(2, {
      page: 2,
      pageSize: 10,
      search: undefined,
      status: undefined,
      where: undefined,
      orderBy: undefined,
    });
  });

  it('create 透传 adminId；update 兼容 flat 与 data 包裹', async () => {
    const service = makeService();
    setAcquisitionLinkService(service as any);
    const caller = createCaller(ALL_PERMS);

    await caller.create({ linkName: '双十二' } as any);
    expect(service.createLink).toHaveBeenCalledWith(
      expect.objectContaining({ linkName: '双十二' }),
      'admin1',
    );

    await caller.update({ id: 'al1', linkName: '改名', campaignName: '活动' });
    expect(service.updateLink).toHaveBeenCalledWith(
      'al1',
      expect.objectContaining({ linkName: '改名', campaignName: '活动' }),
      'admin1',
    );

    await caller.update({ id: 'al1', data: { linkName: 'data 包裹' } } as any);
    expect(service.updateLink).toHaveBeenLastCalledWith(
      'al1',
      expect.objectContaining({ linkName: 'data 包裹' }),
      'admin1',
    );
  });

  it('delete / customers / statistic / quota / syncList / getOne 委托服务', async () => {
    const service = makeService();
    setAcquisitionLinkService(service as any);
    const caller = createCaller(ALL_PERMS);

    await caller.delete({ id: 'al1' });
    expect(service.removeLink).toHaveBeenCalledWith('al1', 'admin1');

    await caller.getOne({ id: 'al1' });
    expect(service.getOne).toHaveBeenCalledWith('al1');

    await caller.customers({ id: 'al1', cursor: 'c1', limit: 50 });
    expect(service.customers).toHaveBeenCalledWith({ id: 'al1', cursor: 'c1', limit: 50 });

    await caller.statistic({ id: 'al1', startDate: '2026-12-20', endDate: '2026-12-24' });
    expect(service.statistic).toHaveBeenCalled();

    await caller.quota({});
    expect(service.quota).toHaveBeenCalled();

    await caller.syncList({});
    expect(service.syncList).toHaveBeenCalled();
  });

  it('formOptions：返回在职有企微 userid 员工 + 部门估算人数', async () => {
    const prisma: any = {
      employee: {
        findMany: vi.fn(async () => [
          { id: 'e1', name: '小王', wecomUserid: 'u1', wecomDeptId: 10 },
          { id: 'e2', name: '无企微', wecomUserid: '', wecomDeptId: null },
        ]),
        groupBy: vi.fn(async () => [{ wecomDeptId: 10, _count: { _all: 3 } }]),
      },
      wecomDepartment: {
        findMany: vi.fn(async () => [{ deptId: 10, name: '销售部', parentId: 1, order: 1 }]),
      },
    };
    setAcquisitionLinkService(makeService() as any);
    const caller = createCaller(ALL_PERMS, prisma);
    const res = await caller.formOptions({});
    expect(res.employees).toEqual([{ id: 'e1', name: '小王', wecomUserid: 'u1', wecomDeptId: 10 }]);
    expect(res.departments).toEqual([
      { deptId: 10, name: '销售部', parentId: 1, order: 1, employeeCount: 3 },
    ]);
  });
});
