import { describe, expect, it, vi } from 'vitest';
import { storeGroupCodeRouter } from './groupcode.router';

function createCaller(prismaOverrides: Record<string, any> = {}) {
  const prisma: any = {
    storeGroupCode: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      findUnique: vi.fn(async () => null),
      ...prismaOverrides.storeGroupCode,
    },
    store: {
      findMany: vi.fn(async () => []),
      ...prismaOverrides.store,
    },
  };
  const caller = storeGroupCodeRouter.createCaller({
    prisma,
    user: { id: 'admin1', permissions: ['groupcode:read'], roles: [] },
  } as any);
  return { caller, prisma };
}

const SAMPLE_CODE = {
  id: 'gc_1',
  storeId: 's1',
  name: '滨江店客户群',
  state: 'gc_abc123',
  joinWayConfigId: 'jw_1',
  qrUrl: 'https://qr/join.png',
  autoCreateRoom: true,
  roomBaseName: '滨江店福利群',
  roomBaseId: 1,
  seedChatIds: ['c1', 'c2'],
  status: 'ACTIVE',
  store: { id: 's1', name: '滨江店', status: 'ACTIVE' },
  chats: [
    { id: 'r1', chatId: 'c1', isSeed: true, status: 'NORMAL', memberCount: 10, customerCount: 8 },
    { id: 'r2', chatId: 'c2', isSeed: true, status: 'NORMAL', memberCount: 20, customerCount: 18 },
    {
      id: 'r3',
      chatId: 'c3',
      isSeed: false,
      status: 'DISMISSED',
      memberCount: 99,
      customerCount: 99,
    },
  ],
};

describe('storeGroupCode.getMany', () => {
  it('返回分页列表并附种子群数 / 正常群数 / 总人数 / 客户数（只统计 NORMAL 群）', async () => {
    const { caller, prisma } = createCaller({
      storeGroupCode: {
        findMany: vi.fn(async () => [SAMPLE_CODE]),
        count: vi.fn(async () => 1),
      },
    });

    const res = await caller.getMany({ page: 1, pageSize: 10 });

    expect(res.total).toBe(1);
    expect(res.totalPages).toBe(1);
    expect(res.items[0]).toMatchObject({
      seedCount: 2,
      chatCount: 2,
      totalMembers: 30,
      totalCustomers: 26,
      store: { name: '滨江店' },
    });
    expect(prisma.storeGroupCode.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 10,
        include: expect.objectContaining({ store: expect.anything() }),
      }),
    );
  });

  it('搜索关键字落在配置名 / state / 门店名', async () => {
    const { caller, prisma } = createCaller();
    await caller.getMany({ search: '滨江' });
    const where = prisma.storeGroupCode.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual(
      expect.arrayContaining([
        { name: { contains: '滨江', mode: 'insensitive' } },
        { state: { contains: '滨江', mode: 'insensitive' } },
        { store: { name: { contains: '滨江', mode: 'insensitive' } } },
      ]),
    );
  });
});

describe('storeGroupCode.getOne / listStoreCandidates', () => {
  it('getOne 附群统计；不存在返回 null', async () => {
    const { caller } = createCaller({
      storeGroupCode: { findUnique: vi.fn(async () => SAMPLE_CODE) },
    });
    const res = await caller.getOne({ id: 'gc_1' });
    expect(res).toMatchObject({ id: 'gc_1', chatCount: 2, totalMembers: 30 });

    const empty = createCaller();
    await expect(empty.caller.getOne({ id: 'missing' })).resolves.toBeNull();
  });

  it('listStoreCandidates 标记门店是否已配置群码', async () => {
    const { caller } = createCaller({
      store: {
        findMany: vi.fn(async () => [
          {
            id: 's1',
            name: '滨江店',
            status: 'ACTIVE',
            province: '浙江省',
            city: '杭州市',
            district: '滨江区',
            storeGroupCode: { id: 'gc_1', name: '滨江店客户群', status: 'ACTIVE' },
          },
          {
            id: 's2',
            name: '西湖店',
            status: 'ACTIVE',
            province: '浙江省',
            city: '杭州市',
            district: '西湖区',
            storeGroupCode: null,
          },
        ]),
      },
    });

    const res = await caller.listStoreCandidates();
    expect(res.items).toEqual([
      expect.objectContaining({ id: 's1', hasGroupCode: true, groupCodeId: 'gc_1' }),
      expect.objectContaining({ id: 's2', hasGroupCode: false, groupCodeId: null }),
    ]);
  });
});
