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
  it('排除营销辅助品：where 带 marketingOnly:false', async () => {
    const { controller, prisma } = makeController(null);
    await controller.getActive();
    expect(prisma.product.findMany.mock.calls[0][0].where).toMatchObject({
      status: 'ACTIVE',
      deletedAt: null,
      marketingOnly: false,
    });
  });
});

describe('ProductController.getBySlug（详情可达）', () => {
  it('marketingOnly 商品按 slug 正常返回（营销动作直达可用）', async () => {
    const product = { id: 'p1', slug: 'vip-aid', name: '营销辅助品', marketingOnly: true };
    const { controller, prisma } = makeController(product);
    const res = await controller.getBySlug('vip-aid');
    expect(res).toEqual({ data: product });
    // 详情按 slug 查，不带 marketingOnly 过滤
    expect(prisma.product.findUnique.mock.calls[0][0].where).toEqual({
      slug: 'vip-aid',
      deletedAt: null,
    });
  });
});
