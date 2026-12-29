import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CartService } from './cart.service';

/**
 * 构造带 mock 依赖的 CartService（prisma 手写 vi.fn() 对象，仿 mall.service.spec）。
 */
function createCartService(opts?: {
  existing?: any;
  count?: number;
  product?: any;
  listRows?: any[];
}) {
  const cartItem = {
    findMany: vi.fn(async () => opts?.listRows ?? []),
    findUnique: vi.fn(async () => opts?.existing ?? null),
    findFirst: vi.fn(async ({ where }: any) =>
      where?.userId === 'u1' ? { id: where.id, userId: 'u1', productId: 'p1', quantity: 1 } : null,
    ),
    create: vi.fn(async (args: any) => ({ id: 'ci-new', ...args.data })),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    delete: vi.fn(async (args: any) => ({ id: args.where.id })),
    deleteMany: vi.fn(async () => ({ count: 2 })),
    count: vi.fn(async () => opts?.count ?? 0),
  };
  const product = {
    findFirst: vi.fn(async () => (opts && 'product' in opts ? opts.product : { id: 'p1' })),
  };
  const prisma: any = { cartItem, product };
  return { service: new CartService(prisma), cartItem, product };
}

describe('CartService', () => {
  it('list：商品 select 透出 stock（售罄态感知）并带 categoryRef 派生 displayOnly', async () => {
    const { service, cartItem } = createCartService();

    await service.list('u1');

    expect(cartItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1' },
        include: {
          product: {
            select: expect.objectContaining({
              id: true,
              priceFen: true,
              status: true,
              stock: true,
              categoryRef: { select: { displayOnly: true } },
            }),
          },
        },
      }),
    );
  });

  it('list：displayOnly 分类平铺到 product.displayOnly 且不透出 categoryRef', async () => {
    const { service } = createCartService({
      listRows: [
        {
          id: 'ci1',
          quantity: 1,
          product: {
            id: 'p1',
            name: '门店面霜',
            status: 'ACTIVE',
            stock: 5,
            categoryRef: { displayOnly: true },
          },
        },
        {
          id: 'ci2',
          quantity: 2,
          product: { id: 'p2', name: '精华', status: 'ACTIVE', stock: 1, categoryRef: null },
        },
      ],
    });

    const rows = (await service.list('u1')) as any[];

    expect(rows[0].product).toMatchObject({ id: 'p1', displayOnly: true });
    expect(rows[0].product).not.toHaveProperty('categoryRef');
    expect(rows[1].product).toMatchObject({ id: 'p2', displayOnly: false });
  });

  it('add：仅展示不售卖分类商品拒绝加购（明确业务提示）', async () => {
    const { service, cartItem } = createCartService({
      product: { id: 'p1', stock: 5, categoryRef: { displayOnly: true } },
    });

    await expect(service.add('u1', { productId: 'p1' })).rejects.toThrow(
      '门店产品仅展示，暂不支持购买',
    );
    expect(cartItem.create).not.toHaveBeenCalled();
  });

  it('add：新商品建行', async () => {
    const { service, cartItem } = createCartService();

    await service.add('u1', { productId: 'p1', quantity: 2 });

    expect(cartItem.create).toHaveBeenCalledWith({
      data: { userId: 'u1', productId: 'p1', quantity: 2 },
    });
  });

  it('add：同商品已存在 → 数量累加（clamp 99）', async () => {
    const { service, cartItem } = createCartService({ existing: { id: 'ci1', quantity: 98 } });

    await service.add('u1', { productId: 'p1', quantity: 5 });

    expect(cartItem.update).toHaveBeenCalledWith({
      where: { id: 'ci1' },
      data: { quantity: 99 }, // 98 + 5 clamp 到 99
    });
  });

  it('add：下架商品拒绝', async () => {
    const { service } = createCartService({ product: null });

    await expect(service.add('u1', { productId: 'p1' })).rejects.toThrow(BadRequestException);
  });

  it('add：购物车行数达上限拒绝', async () => {
    const { service } = createCartService({ count: 50 });

    await expect(service.add('u1', { productId: 'p1' })).rejects.toThrow('购物车已满');
  });

  it('add：非法参数（数量超 99）400', async () => {
    const { service } = createCartService();

    await expect(service.add('u1', { productId: 'p1', quantity: 100 })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('updateQuantity：本人项可改', async () => {
    const { service, cartItem } = createCartService();

    await service.updateQuantity('u1', 'ci1', { quantity: 3 });

    expect(cartItem.update).toHaveBeenCalledWith({ where: { id: 'ci1' }, data: { quantity: 3 } });
  });

  it('updateQuantity：他人项 404（数据隔离）', async () => {
    const { service } = createCartService();

    await expect(service.updateQuantity('u2', 'ci1', { quantity: 3 })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('remove：本人项删除并返回 id', async () => {
    const { service, cartItem } = createCartService();

    const res = await service.remove('u1', 'ci1');

    expect(res).toEqual({ id: 'ci1' });
    expect(cartItem.delete).toHaveBeenCalledWith({ where: { id: 'ci1' } });
  });

  it('clear：清空本人购物车', async () => {
    const { service, cartItem } = createCartService();

    const res = await service.clear('u1');

    expect(res).toEqual({ cleared: 2 });
    expect(cartItem.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });
});
