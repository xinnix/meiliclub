import { describe, expect, it, vi } from 'vitest';
import { productRouter } from './product.router';

function createCaller(overrides: Record<string, any> = {}) {
  const prisma: any = {
    product: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'p_new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      ...overrides.product,
    },
    productCategory: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'pc_new', ...data })),
      ...overrides.productCategory,
    },
  };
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
