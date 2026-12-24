import { describe, expect, it, vi } from 'vitest';
import { storeRouter } from './store.router';

function createCaller(prismaOverrides: Record<string, any> = {}) {
  const prisma: any = {
    store: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      ...prismaOverrides.store,
    },
    wecomDepartment: {
      findMany: vi.fn(async () => []),
      ...prismaOverrides.wecomDepartment,
    },
    channelBinding: {
      count: vi.fn(async () => 0),
      ...prismaOverrides.channelBinding,
    },
    order: {
      count: vi.fn(async () => 0),
      ...prismaOverrides.order,
    },
    employee: {
      groupBy: vi.fn(async () => []),
      ...prismaOverrides.employee,
    },
  };
  const caller = storeRouter.createCaller({
    prisma,
    user: { id: 'admin1', permissions: ['store:read'], roles: [] },
  } as any);
  return { caller, prisma };
}

const SAMPLE_STORE = {
  id: 's1',
  name: '罗丽芬滨江店',
  externalId: 9001,
  status: 'ACTIVE',
  deletedAt: null,
  dealer: { id: 'd1', externalId: 10, name: '浙江经销商', level: '地区' },
  liveCode: { id: 'lc1', name: '滨江活码', state: 'lc_1', status: 'ACTIVE', qrUrl: null },
  storeGroupCode: {
    id: 'gc1',
    name: '滨江店客户群',
    state: 'gc_abc123',
    status: 'ACTIVE',
    qrUrl: 'https://qr/join.png',
    autoCreateRoom: true,
    roomBaseName: '滨江店福利群',
    roomBaseId: 1,
    seedChatIds: ['c1'],
    updatedAt: new Date(),
    chats: [
      {
        id: 'r1',
        chatId: 'c1',
        name: '种子群',
        ownerUserid: 'emp1',
        memberCount: 5,
        customerCount: 3,
        isSeed: true,
        status: 'NORMAL',
        syncedAt: null,
      },
    ],
  },
  staff: [
    { id: 'st1', name: '美容师A', isActive: true, employeeId: 'e1', employee: { id: 'e1' } },
    { id: 'st2', name: '美容师B', isActive: true, employeeId: null, employee: null },
    { id: 'st3', name: '离职美容师', isActive: false, employeeId: null, employee: null },
  ],
  merchant: { id: 'm1', applyState: 'FINISH', subMchid: '1900001234' },
};

describe('store.getDetail 门店 360 详情查询', () => {
  it('按主键 id 返回门店完整聚合详情与统计计数', async () => {
    const { caller, prisma } = createCaller({
      store: { findUnique: vi.fn(async () => SAMPLE_STORE) },
      wecomDepartment: {
        findMany: vi.fn(async () => [
          { deptId: 201, name: '滨江店部', parentId: 1, syncedAt: new Date() },
        ]),
      },
      employee: {
        groupBy: vi.fn(async () => [{ wecomDeptId: 201, _count: { _all: 3 } }]),
      },
      channelBinding: { count: vi.fn(async () => 12) },
      order: { count: vi.fn(async () => 45) },
    });

    const res = await caller.getDetail({ id: 's1' });

    expect(prisma.store.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's1' } }),
    );
    expect(res.counts).toEqual({
      staffTotal: 3,
      staffActive: 2,
      staffPaired: 1,
      activeBindings: 12,
      orders: 45,
      wecomDepts: 1,
    });
    expect(res.wecomDepartments[0].employeeCount).toBe(3);
    expect(res.storeGroupCode).toMatchObject({ id: 'gc1', name: '滨江店客户群' });
    expect(prisma.store.findUnique.mock.calls[0][0].include.storeGroupCode).toBeTruthy();
  });

  it('支持 ext:<externalId> 下钻查找一物一码同步门店', async () => {
    const { caller, prisma } = createCaller({
      store: { findUnique: vi.fn(async () => SAMPLE_STORE) },
    });

    const res = await caller.getDetail({ id: 'ext:9001' });

    expect(prisma.store.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { externalId: 9001 } }),
    );
    expect(res.id).toBe('s1');
  });

  it('门店不存在或已软删时抛出 NotFound', async () => {
    const { caller } = createCaller({
      store: { findUnique: vi.fn(async () => ({ ...SAMPLE_STORE, deletedAt: new Date() })) },
    });

    await expect(caller.getDetail({ id: 's1' })).rejects.toThrow();
    await expect(caller.getDetail({ id: 'ext:invalid' })).rejects.toThrow();
  });
});
