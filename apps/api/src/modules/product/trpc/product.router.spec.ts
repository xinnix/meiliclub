import { describe, expect, it, vi } from 'vitest';
import { productRouter } from './product.router';
import { setInventoryService, setMasterDataGuardService } from '../../../trpc/trpc';
import { MasterDataGuardService } from '../../masterdata/master-data-guard.service';
import { InventoryService } from '../services/inventory.service';

function createCaller(overrides: Record<string, any> = {}) {
  const prisma: any = {
    product: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'p_new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      updateMany: vi.fn(async () => ({ count: 1 })),
      ...overrides.product,
    },
    productCategory: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'pc_new', ...data })),
      ...overrides.productCategory,
    },
    productStockLog: {
      create: vi.fn(async ({ data }: any) => ({ id: 'log_new', ...data })),
      ...overrides.productStockLog,
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  setInventoryService(new InventoryService(prisma, undefined));
  // 默认 LOCAL：主数据托管未启用，旧行为零影响
  setMasterDataGuardService(new MasterDataGuardService({ get: () => undefined } as any));
  const caller = productRouter.createCaller({
    prisma,
    user: {
      id: 'admin1',
      permissions: ['product:read', 'product:create', 'product:update', 'product:delete'],
      roles: [],
    },
  } as any);
  return { caller: caller as any, prisma };
}

const BASE_PRODUCT = { name: '精华液', slug: 'essence', priceFen: 19900 };

describe('product router 分类绑定同步', () => {
  it('create 传 categoryId：校验分类存在并同步写入 category 文本', async () => {
    const { caller, prisma } = createCaller({
      productCategory: {
        findFirst: vi.fn(async () => ({ id: 'c1', name: '精华', status: 'ACTIVE' })),
      },
    });
    await caller.create({ data: { ...BASE_PRODUCT, categoryId: 'c1' } });
    expect(prisma.productCategory.findFirst).toHaveBeenCalledWith({
      where: { id: 'c1', deletedAt: null },
      select: { id: true, name: true, status: true },
    });
    expect(prisma.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ categoryId: 'c1', category: '精华' }),
      }),
    );
  });

  it('create 传不存在的 categoryId → BAD_REQUEST 且不创建商品', async () => {
    const { caller, prisma } = createCaller();
    await expect(
      caller.create({ data: { ...BASE_PRODUCT, categoryId: 'missing' } }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(prisma.product.create).not.toHaveBeenCalled();
  });

  it('create 只传旧 category 文本：按名称查找或新建分类并绑定 categoryId', async () => {
    const existing = createCaller({
      productCategory: {
        findFirst: vi.fn(async () => ({ id: 'c_exist', name: '面霜', status: 'ACTIVE' })),
      },
    });
    await existing.caller.create({ data: { ...BASE_PRODUCT, category: ' 面霜 ' } });
    expect(existing.prisma.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ categoryId: 'c_exist', category: '面霜' }),
      }),
    );

    const created = createCaller({
      productCategory: {
        findFirst: vi.fn(async () => null),
        create: vi.fn(async ({ data }: any) => ({ id: 'pc_new', name: data.name })),
      },
    });
    await created.caller.create({ data: { ...BASE_PRODUCT, category: '新类目' } });
    expect(created.prisma.productCategory.create).toHaveBeenCalledWith({
      data: { name: '新类目', status: 'ACTIVE' },
      select: { id: true, name: true },
    });
    expect(created.prisma.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ categoryId: 'pc_new', category: '新类目' }),
      }),
    );
  });

  it('update 传 categoryId=null：同时清空 categoryId 与 category 文本', async () => {
    const { caller, prisma } = createCaller({
      product: { findUnique: vi.fn(async () => ({ id: 'p1', slug: 'essence' })) },
    });
    await caller.update({ id: 'p1', data: { categoryId: null } });
    expect(prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ categoryId: null, category: null }),
      }),
    );
  });

  it('update 传 categoryId：校验分类并刷新文本；不传分类字段时保持原值不动', async () => {
    const { caller, prisma } = createCaller({
      product: { findUnique: vi.fn(async () => ({ id: 'p1', slug: 'essence' })) },
      productCategory: {
        findFirst: vi.fn(async () => ({ id: 'c1', name: '新精华', status: 'ACTIVE' })),
      },
    });
    await caller.update({ id: 'p1', data: { categoryId: 'c1' } });
    expect(prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ categoryId: 'c1', category: '新精华' }),
      }),
    );

    const untouched = createCaller({
      product: { findUnique: vi.fn(async () => ({ id: 'p1', slug: 'essence' })) },
    });
    await untouched.caller.update({ id: 'p1', data: { name: '改名' } });
    const updateData = untouched.prisma.product.update.mock.calls[0][0].data;
    expect(updateData).not.toHaveProperty('categoryId');
    expect(updateData).not.toHaveProperty('category');
  });

  it('update 只传旧 category 文本（空串）：清空绑定', async () => {
    const { caller, prisma } = createCaller({
      product: { findUnique: vi.fn(async () => ({ id: 'p1', slug: 'essence' })) },
    });
    await caller.update({ id: 'p1', data: { category: '  ' } });
    expect(prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ categoryId: null, category: null }),
      }),
    );
  });
});

describe('product router 库存流水（INIT / ADJUST_SET）', () => {
  it('create 带 stock：创建商品同事务写 INIT 流水', async () => {
    const { caller, prisma } = createCaller();
    await caller.create({ data: { ...BASE_PRODUCT, stock: 10 } });
    expect(prisma.product.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ stock: 10 }) }),
    );
    expect(prisma.productStockLog.create).toHaveBeenCalledWith({
      data: {
        productId: 'p_new',
        type: 'INIT',
        delta: 10,
        beforeStock: null,
        afterStock: 10,
        reason: '新建商品',
        operatorId: 'admin1',
      },
    });
  });

  it('create 带 stock=null（不限）：INIT 流水 delta=0、afterStock=null', async () => {
    const { caller, prisma } = createCaller();
    await caller.create({ data: { ...BASE_PRODUCT, stock: null } });
    expect(prisma.productStockLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'INIT',
        delta: 0,
        beforeStock: null,
        afterStock: null,
      }),
    });
  });

  it('create 不带 stock：不写 INIT 流水', async () => {
    const { caller, prisma } = createCaller();
    await caller.create({ data: { ...BASE_PRODUCT } });
    expect(prisma.productStockLog.create).not.toHaveBeenCalled();
  });

  it('update 带不同 stock：走 ADJUST_SET 记账（reason=商品编辑）且不直接写 stock', async () => {
    const { caller, prisma } = createCaller({
      product: {
        findUnique: vi.fn(async () => ({ id: 'p1', slug: 'essence', stock: 5 })),
        update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      },
    });
    await caller.update({ id: 'p1', data: { stock: 9 } });

    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', deletedAt: null, stock: 5 },
      data: { stock: 9, updatedById: 'admin1' },
    });
    expect(prisma.productStockLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        productId: 'p1',
        type: 'ADJUST_SET',
        delta: 4,
        beforeStock: 5,
        afterStock: 9,
        reason: '商品编辑',
        operatorId: 'admin1',
      }),
    });
  });

  it('update stock 与现值相同：不写流水', async () => {
    const { caller, prisma } = createCaller({
      product: {
        findUnique: vi.fn(async () => ({ id: 'p1', slug: 'essence', stock: 5 })),
      },
    });
    await caller.update({ id: 'p1', data: { stock: 5 } });
    expect(prisma.productStockLog.create).not.toHaveBeenCalled();
  });

  it('update 带 lowStockThreshold 正常透传；非法值被 schema 拒绝', async () => {
    const { caller, prisma } = createCaller({
      product: {
        findUnique: vi.fn(async () => ({ id: 'p1', slug: 'essence', stock: 5 })),
      },
    });
    await caller.update({ id: 'p1', data: { lowStockThreshold: 3 } });
    expect(prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lowStockThreshold: 3 }) }),
    );

    await expect(
      caller.update({ id: 'p1', data: { lowStockThreshold: -1 } }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('product router 列表/详情透出 displayOnly（门店产品仅展示）', () => {
  it('getMany：include categoryRef 并平铺 displayOnly，不透出 categoryRef', async () => {
    const { caller, prisma } = createCaller({
      product: {
        findMany: vi.fn(async () => [
          { id: 'p1', name: '门店面霜', categoryRef: { displayOnly: true } },
          { id: 'p2', name: '精华', categoryRef: { displayOnly: false } },
        ]),
        count: vi.fn(async () => 2),
      },
    });
    const res = await caller.getMany({ page: 1, pageSize: 10 });
    expect(prisma.product.findMany.mock.calls[0][0].include).toEqual({
      categoryRef: { select: { displayOnly: true } },
    });
    expect(res.items).toEqual([
      { id: 'p1', name: '门店面霜', displayOnly: true },
      { id: 'p2', name: '精华', displayOnly: false },
    ]);
  });

  it('getOne：平铺 displayOnly', async () => {
    const { caller } = createCaller({
      product: {
        findUnique: vi.fn(async () => ({
          id: 'p1',
          name: '门店面霜',
          categoryRef: { displayOnly: true },
        })),
      },
    });
    const res = await caller.getOne({ id: 'p1' });
    expect(res).toEqual({ id: 'p1', name: '门店面霜', displayOnly: true });
  });
});
