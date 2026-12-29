import { describe, expect, it, vi } from 'vitest';
import { productCategoryRouter } from './product-category.router';

function createCaller(overrides: Record<string, any> = {}) {
  const prisma: any = {
    productCategory: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'pc_new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      updateMany: vi.fn(async () => ({ count: 0 })),
      ...overrides.productCategory,
    },
    product: {
      count: vi.fn(async () => 0),
      updateMany: vi.fn(async () => ({ count: 0 })),
      ...overrides.product,
    },
    profitSharingRule: {
      count: vi.fn(async () => 0),
      updateMany: vi.fn(async () => ({ count: 0 })),
      ...overrides.profitSharingRule,
    },
    $transaction: vi.fn(async (fn: any) => fn(overrides.tx ?? prisma)),
  };
  const caller = productCategoryRouter.createCaller({
    prisma,
    user: {
      id: 'admin1',
      permissions: [
        'productCategory:read',
        'productCategory:create',
        'productCategory:update',
        'productCategory:delete',
      ],
      roles: [],
    },
  } as any);
  return { caller: caller as any, prisma };
}

describe('productCategory router', () => {
  it('list 默认只返回启用分类且带 productCount/displayOnly；includeArchived=true 包含停用', async () => {
    const findMany = vi.fn(
      async (_args?: any): Promise<any[]> => [
        {
          id: 'c1',
          name: '精华',
          sort: 0,
          status: 'ACTIVE',
          displayOnly: false,
          _count: { products: 3 },
        },
      ],
    );
    const { caller, prisma } = createCaller({ productCategory: { findMany } });
    const res = await caller.list({});
    expect(res).toEqual([
      {
        id: 'c1',
        name: '精华',
        sort: 0,
        status: 'ACTIVE',
        displayOnly: false,
        productCount: 3,
      },
    ]);
    expect(findMany.mock.calls[0][0].where).toEqual({ deletedAt: null, status: 'ACTIVE' });

    await caller.list({ includeArchived: true });
    expect(findMany.mock.calls[1][0].where).toEqual({ deletedAt: null });
  });

  it('getMany 支持搜索/分页并附带商品数', async () => {
    const { caller, prisma } = createCaller({
      productCategory: {
        findMany: vi.fn(async () => [
          { id: 'c1', name: '精华', sort: 0, status: 'ACTIVE', _count: { products: 2 } },
        ]),
        count: vi.fn(async () => 1),
      },
    });
    const res = await caller.getMany({ page: 1, pageSize: 10, search: '精' });
    expect(prisma.productCategory.findMany.mock.calls[0][0]).toMatchObject({
      where: { deletedAt: null, name: { contains: '精', mode: 'insensitive' } },
      include: { _count: { select: { products: { where: { deletedAt: null } } } } },
    });
    expect(res.total).toBe(1);
    expect(res.items[0].productCount).toBe(2);
  });

  it('create：重名拒绝（CONFLICT）；正常则去空白后创建', async () => {
    const dup = createCaller({
      productCategory: { findFirst: vi.fn(async () => ({ id: 'c_exist', name: '精华' })) },
    });
    await expect(dup.caller.create({ data: { name: '精华' } })).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    const ok = createCaller();
    await ok.caller.create({ data: { name: '  精华  ', sort: 10 } });
    expect(ok.prisma.productCategory.create).toHaveBeenCalledWith({
      data: { name: '精华', sort: 10, status: 'ACTIVE', displayOnly: false },
    });
  });

  it('create/update 支持 displayOnly 开关（仅展示不售卖）', async () => {
    const created = createCaller();
    await created.caller.create({ data: { name: '门店产品', displayOnly: true } });
    expect(created.prisma.productCategory.create).toHaveBeenCalledWith({
      data: { name: '门店产品', sort: 0, status: 'ACTIVE', displayOnly: true },
    });

    const updated = createCaller({
      productCategory: {
        findFirst: vi.fn(async () => ({
          id: 'c1',
          name: '门店产品',
          status: 'ACTIVE',
          displayOnly: false,
        })),
      },
    });
    await updated.caller.update({ id: 'c1', data: { displayOnly: true } });
    expect(updated.prisma.productCategory.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { name: '门店产品', displayOnly: true },
    });
  });

  it('update 改名：事务内同步刷新引用该分类的商品与分账规则冗余文本', async () => {
    const { caller, prisma } = createCaller({
      productCategory: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: 'c1', name: '旧类目', status: 'ACTIVE' })
          .mockResolvedValueOnce(null),
        update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      },
    });
    await caller.update({ id: 'c1', data: { name: '新类目', sort: 5 } });
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.productCategory.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { name: '新类目', sort: 5 },
    });
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { categoryId: 'c1' },
      data: { category: '新类目' },
    });
    expect(prisma.profitSharingRule.updateMany).toHaveBeenCalledWith({
      where: { categoryId: 'c1' },
      data: { category: '新类目' },
    });
  });

  it('update 重名拒绝；仅改状态不改名不刷新引用文本', async () => {
    const dup = createCaller({
      productCategory: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: 'c1', name: '旧类目', status: 'ACTIVE' })
          .mockResolvedValueOnce({ id: 'c2', name: '新类目', status: 'ACTIVE' }),
      },
    });
    await expect(dup.caller.update({ id: 'c1', data: { name: '新类目' } })).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    const archive = createCaller({
      productCategory: {
        findFirst: vi.fn(async () => ({ id: 'c1', name: '旧类目', status: 'ACTIVE' })),
      },
    });
    await archive.caller.update({ id: 'c1', data: { status: 'ARCHIVED' } });
    expect(archive.prisma.product.updateMany).not.toHaveBeenCalled();
    expect(archive.prisma.profitSharingRule.updateMany).not.toHaveBeenCalled();
  });

  it('delete 被商品或分账规则引用时拒绝并提示改为停用；未引用则软删', async () => {
    const blockedByProduct = createCaller({
      productCategory: { findFirst: vi.fn(async () => ({ id: 'c1', name: '精华' })) },
      product: { count: vi.fn(async () => 2) },
    });
    await expect(blockedByProduct.caller.delete({ id: 'c1' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringContaining('停用'),
    });
    expect(blockedByProduct.prisma.productCategory.update).not.toHaveBeenCalled();

    const blockedByRule = createCaller({
      productCategory: { findFirst: vi.fn(async () => ({ id: 'c1', name: '精华' })) },
      profitSharingRule: { count: vi.fn(async () => 1) },
    });
    await expect(blockedByRule.caller.delete({ id: 'c1' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    const ok = createCaller({
      productCategory: { findFirst: vi.fn(async () => ({ id: 'c1', name: '空分类' })) },
    });
    await ok.caller.delete({ id: 'c1' });
    expect(ok.prisma.productCategory.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { deletedAt: expect.any(Date) },
    });
  });

  it('缺少权限时 FORBIDDEN', async () => {
    const prisma: any = { productCategory: { findMany: vi.fn() } };
    const caller = productCategoryRouter.createCaller({
      prisma,
      user: { id: 'u', permissions: [], roles: [] },
    } as any);
    await expect((caller as any).list({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
