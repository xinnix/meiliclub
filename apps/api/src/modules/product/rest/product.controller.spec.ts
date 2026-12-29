import { describe, expect, it, vi } from 'vitest';
import { ProductController } from './product.controller';

/**
 * /products/active（miniapp 商城列表唯一数据源）与 /products/:slug（详情直达）契约：
 * - active：营销辅助品（marketingOnly）不进顾客侧浏览入口
 * - slug 详情：营销辅助品必须可达（券卡/欢迎卡/挂单指向它的直达路径，不做 marketingOnly 过滤）
 */

function makeController(product: any) {
  const prisma: any = {
    product: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => product),
    },
  };
  const controller = new ProductController(prisma, {
    getRecommendations: vi.fn(async () => []),
  } as any);
  return { controller, prisma };
}

describe('ProductController.getActive', () => {
  it('排除营销辅助品：where 带 marketingOnly:false；select 带 categoryRef 并平铺 displayOnly', async () => {
    const { controller, prisma } = makeController(null);
    prisma.product.findMany.mockResolvedValueOnce([
      { id: 'p1', name: '门店产品', categoryRef: { displayOnly: true } },
      { id: 'p2', name: '普通商品', categoryRef: { displayOnly: false } },
      { id: 'p3', name: '未分类', categoryRef: null },
    ]);
    const res = await controller.getActive();
    expect(prisma.product.findMany.mock.calls[0][0].where).toMatchObject({
      status: 'ACTIVE',
      deletedAt: null,
      marketingOnly: false,
    });
    expect(prisma.product.findMany.mock.calls[0][0].select).toMatchObject({
      categoryRef: { select: { displayOnly: true } },
    });
    expect(res.data).toEqual([
      { id: 'p1', name: '门店产品', displayOnly: true },
      { id: 'p2', name: '普通商品', displayOnly: false },
      { id: 'p3', name: '未分类', displayOnly: false },
    ]);
  });
});

describe('ProductController.getBySlug（详情可达）', () => {
  it('marketingOnly 商品按 slug 正常返回（营销动作直达可用），并平铺 displayOnly', async () => {
    const product = { id: 'p1', slug: 'vip-aid', name: '营销辅助品', marketingOnly: true };
    const { controller, prisma } = makeController(product);
    const res = await controller.getBySlug('vip-aid');
    expect(res).toEqual({ data: { ...product, displayOnly: false } });
    // 详情按 slug 查，不带 marketingOnly 过滤
    expect(prisma.product.findUnique.mock.calls[0][0].where).toEqual({
      slug: 'vip-aid',
      deletedAt: null,
    });
  });

  it('仅展示分类商品详情返回 displayOnly:true', async () => {
    const product = {
      id: 'p2',
      slug: 'store-cream',
      name: '门店面霜',
      categoryRef: { displayOnly: true },
    };
    const { controller } = makeController(product);
    const res = await controller.getBySlug('store-cream');
    expect(res.data).toEqual({
      id: 'p2',
      slug: 'store-cream',
      name: '门店面霜',
      displayOnly: true,
    });
    expect(res.data).not.toHaveProperty('categoryRef');
  });
});

describe('ProductController.getActive / getCategories 分类字段', () => {
  it('getActive select 包含 categoryId', async () => {
    const { controller, prisma } = makeController(null);
    await controller.getActive();
    expect(prisma.product.findMany.mock.calls[0][0].select).toMatchObject({ categoryId: true });
  });

  it('getCategories 只返回 ACTIVE 且有上架可售商品的分类，按 sort 升序，带 productCount 与 displayOnly', async () => {
    const prisma: any = {
      productCategory: {
        findMany: vi.fn(async () => [
          { id: 'c1', name: '精华', sort: 1, displayOnly: false, _count: { products: 2 } },
          { id: 'c2', name: '门店产品', sort: 2, displayOnly: true, _count: { products: 1 } },
        ]),
      },
    };
    const controller = new ProductController(prisma, { getRecommendations: vi.fn() } as any);
    const res = await controller.getCategories();
    expect(res).toEqual({
      data: [
        { id: 'c1', name: '精华', sort: 1, displayOnly: false, productCount: 2 },
        { id: 'c2', name: '门店产品', sort: 2, displayOnly: true, productCount: 1 },
      ],
    });
    const args = prisma.productCategory.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      status: 'ACTIVE',
      deletedAt: null,
      products: { some: { status: 'ACTIVE', deletedAt: null, marketingOnly: false } },
    });
    expect(args.select).toMatchObject({ displayOnly: true });
    expect(args.orderBy).toEqual([{ sort: 'asc' }, { createdAt: 'asc' }]);
  });
});
