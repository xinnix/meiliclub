import { describe, expect, it, vi } from 'vitest';
import {
  skinServiceItemRouter,
  syncStoreServiceItems,
  toServiceItemView,
} from './skin-service-item.router';

function createCaller(prismaOverrides: Record<string, any> = {}) {
  const prisma: any = {
    skinServiceItem: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'item_new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      updateMany: vi.fn(async () => ({ count: 0 })),
      ...prismaOverrides.skinServiceItem,
    },
    serviceCategory: {
      findFirst: vi.fn(async () => ({ id: 'c_hydrate', name: '补水保湿' })),
      ...prismaOverrides.serviceCategory,
    },
    store: {
      count: vi.fn(async ({ where }: any) => where?.id?.in?.length ?? 2),
      ...prismaOverrides.store,
    },
    storeServiceItem: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      createMany: vi.fn(async () => ({ count: 0 })),
      ...prismaOverrides.storeServiceItem,
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  prisma.$transaction = vi.fn(async (fn: any) => fn(prisma));
  const caller = skinServiceItemRouter.createCaller({
    prisma,
    user: {
      id: 'admin1',
      permissions: [
        'skinServiceItem:read',
        'skinServiceItem:create',
        'skinServiceItem:update',
        'skinServiceItem:delete',
      ],
      roles: [],
    },
  } as any);
  return { caller: caller as any, prisma };
}

describe('toServiceItemView', () => {
  it('补充 categoryName / parentCategoryId / storeIds / storeCount', () => {
    const view = toServiceItemView({
      id: 'i1',
      name: '水润焕活护理',
      categoryRef: { id: 'c1', name: '补水保湿', parentId: 'p1' },
      storeLinks: [{ storeId: 's1' }, { storeId: 's2' }],
    });
    expect(view).toMatchObject({
      categoryName: '补水保湿',
      parentCategoryId: 'p1',
      storeIds: ['s1', 's2'],
      storeCount: 2,
    });
    expect((view as any).storeLinks).toBeUndefined();
    expect((view as any).categoryRef).toBeUndefined();
  });

  it('无分类/无适用门店时给默认值', () => {
    const view = toServiceItemView({ id: 'i1', categoryRef: null, storeLinks: [] });
    expect(view).toMatchObject({
      categoryName: null,
      parentCategoryId: null,
      storeIds: [],
      storeCount: 0,
    });
  });
});

describe('syncStoreServiceItems', () => {
  it('全量重写适用门店：先删后按顺序建，去重', async () => {
    const tx: any = {
      storeServiceItem: {
        deleteMany: vi.fn(async () => ({ count: 1 })),
        createMany: vi.fn(async () => ({ count: 2 })),
      },
    };
    await syncStoreServiceItems(tx, 'item1', ['s2', 's1', 's2']);
    expect(tx.storeServiceItem.deleteMany).toHaveBeenCalledWith({
      where: { serviceItemId: 'item1' },
    });
    expect(tx.storeServiceItem.createMany).toHaveBeenCalledWith({
      data: [
        { storeId: 's2', serviceItemId: 'item1', sort: 0, status: 'ACTIVE' },
        { storeId: 's1', serviceItemId: 'item1', sort: 1, status: 'ACTIVE' },
      ],
    });
  });

  it('空数组只清空不建行', async () => {
    const tx: any = {
      storeServiceItem: {
        deleteMany: vi.fn(async () => ({ count: 1 })),
        createMany: vi.fn(async () => ({ count: 0 })),
      },
    };
    await syncStoreServiceItems(tx, 'item1', []);
    expect(tx.storeServiceItem.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.storeServiceItem.createMany).not.toHaveBeenCalled();
  });
});

describe('skinServiceItem router', () => {
  it('getMany：软删过滤 + 搜索含分类名 + 返回适用门店聚合', async () => {
    const { caller, prisma } = createCaller({
      skinServiceItem: {
        findMany: vi.fn(async () => [
          {
            id: 'i1',
            name: '水润焕活护理',
            categoryRef: { id: 'c1', name: '补水保湿', parentId: 'p1' },
            storeLinks: [{ storeId: 's1' }],
          },
        ]),
        count: vi.fn(async () => 1),
      },
    });
    const res = await caller.getMany({ search: '水润' });
    expect(prisma.skinServiceItem.findMany.mock.calls[0][0].where).toMatchObject({
      deletedAt: null,
      OR: expect.arrayContaining([
        { name: { contains: '水润', mode: 'insensitive' } },
        { categoryRef: { name: { contains: '水润', mode: 'insensitive' } } },
      ]),
    });
    expect(res.items[0]).toMatchObject({
      categoryName: '补水保湿',
      storeIds: ['s1'],
      storeCount: 1,
    });
  });

  it('create：校验分类与门店 → 同步二级分类名到旧 category → 事务内建适用门店', async () => {
    const { caller, prisma } = createCaller();
    await caller.create({
      data: {
        name: '水润焕活护理',
        priceFen: 39800,
        categoryId: 'c_hydrate',
        images: ['images/a.jpg'],
        storeIds: ['s1', 's2'],
      },
    });

    expect(prisma.serviceCategory.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c_hydrate', deletedAt: null } }),
    );
    expect(prisma.store.count).toHaveBeenCalledWith({
      where: { id: { in: ['s1', 's2'] }, deletedAt: null },
    });
    const createData = prisma.skinServiceItem.create.mock.calls[0][0].data;
    expect(createData).toMatchObject({
      name: '水润焕活护理',
      category: '补水保湿',
      categoryId: 'c_hydrate',
      images: ['images/a.jpg'],
      createdById: 'admin1',
      updatedById: 'admin1',
    });
    expect(createData.storeIds).toBeUndefined();
    expect(prisma.storeServiceItem.createMany).toHaveBeenCalledWith({
      data: [
        { storeId: 's1', serviceItemId: 'item_new', sort: 0, status: 'ACTIVE' },
        { storeId: 's2', serviceItemId: 'item_new', sort: 1, status: 'ACTIVE' },
      ],
    });
  });

  it('create：不传 storeIds 不触碰适用门店表；不传 categoryId 不查分类', async () => {
    const { caller, prisma } = createCaller();
    await caller.create({ data: { name: 'x', priceFen: 100 } });
    expect(prisma.serviceCategory.findFirst).not.toHaveBeenCalled();
    expect(prisma.storeServiceItem.deleteMany).not.toHaveBeenCalled();
    expect(prisma.storeServiceItem.createMany).not.toHaveBeenCalled();
    expect(prisma.skinServiceItem.create.mock.calls[0][0].data.category).toBeUndefined();
  });

  it('create：分类不存在 → BAD_REQUEST 且不建记录', async () => {
    const { caller, prisma } = createCaller({
      serviceCategory: { findFirst: vi.fn(async () => null) },
    });
    await expect(
      caller.create({ data: { name: 'x', priceFen: 100, categoryId: 'nope' } }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(prisma.skinServiceItem.create).not.toHaveBeenCalled();
  });

  it('create：适用门店含不存在门店 → BAD_REQUEST', async () => {
    const { caller, prisma } = createCaller({ store: { count: vi.fn(async () => 1) } });
    await expect(
      caller.create({ data: { name: 'x', priceFen: 100, storeIds: ['s1', 's2'] } }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(prisma.skinServiceItem.create).not.toHaveBeenCalled();
  });

  it('update：传 storeIds 全量替换；传空数组清空；不传不动', async () => {
    const { caller, prisma } = createCaller();
    await caller.update({ id: 'i1', data: { storeIds: ['s1'] } });
    expect(prisma.storeServiceItem.deleteMany).toHaveBeenCalledTimes(1);
    expect(prisma.storeServiceItem.createMany).toHaveBeenCalledWith({
      data: [{ storeId: 's1', serviceItemId: 'i1', sort: 0, status: 'ACTIVE' }],
    });

    const cleared = createCaller();
    await cleared.caller.update({ id: 'i1', data: { storeIds: [] } });
    expect(cleared.prisma.storeServiceItem.deleteMany).toHaveBeenCalledTimes(1);
    expect(cleared.prisma.storeServiceItem.createMany).not.toHaveBeenCalled();

    const untouched = createCaller();
    await untouched.caller.update({ id: 'i1', data: { name: '改名' } });
    expect(untouched.prisma.storeServiceItem.deleteMany).not.toHaveBeenCalled();
  });

  it('update：传 categoryId 同步旧 category 文本为二级分类名', async () => {
    const { caller, prisma } = createCaller();
    await caller.update({ id: 'i1', data: { categoryId: 'c_hydrate' } });
    expect(prisma.skinServiceItem.update.mock.calls[0][0].data).toMatchObject({
      categoryId: 'c_hydrate',
      category: '补水保湿',
    });
  });

  it('getOne：不存在返回 NOT_FOUND', async () => {
    const { caller } = createCaller();
    await expect(caller.getOne({ id: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
