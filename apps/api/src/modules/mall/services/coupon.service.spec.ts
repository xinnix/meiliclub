import { describe, expect, it, vi } from 'vitest';
import { CouponService } from './coupon.service';

/**
 * 我的券列表扩展（C2）：兑换卡行为不变，到店券带券码/门店/状态/有效期。
 */
function createCtx() {
  const now = new Date('2026-12-07T00:00:00Z');
  const expireAt = new Date('2027-01-06T00:00:00Z');
  const prisma: any = {
    coupon: {
      findMany: vi.fn(async () => [
        {
          id: 'c-redeem',
          token: 'redeemtoken',
          status: 'ISSUED',
          issuedVia: 'MARKETING',
          expireAt,
          redeemedAt: null,
          template: {
            kind: 'REDEEM',
            name: '精华液兑换卡',
            product: { name: '精华液', coverImage: 'img/a.jpg' },
          },
          order: null,
        },
        {
          id: 'c-visit',
          token: 'visittoken',
          status: 'ISSUED',
          issuedVia: 'STORE_CLAIM',
          expireAt,
          redeemedAt: null,
          template: {
            kind: 'STORE_VISIT',
            name: '屏障修护护理 60 分钟',
            product: { name: '屏障修护护理', coverImage: null },
          },
          order: null,
        },
      ]),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    order: {
      findMany: vi.fn(async () => [
        {
          id: 'o1',
          orderNo: 'WS20261207ABC001',
          status: 'PAID',
          discountCouponId: 'c-visit',
          storeId: 's1',
          originalAmountFen: 39800,
          expireAt,
          store: { name: '滨江店' },
        },
      ]),
    },
  };
  const service = new CouponService(prisma, {} as any, { get: vi.fn(() => 'test-secret') } as any);
  return { service, prisma, now };
}

describe('CouponService.listForUser（到店券扩展）', () => {
  it('兑换卡字段不变，到店券带券码/门店/状态/有效期', async () => {
    const ctx = createCtx();

    const items = await ctx.service.listForUser('u1');

    const redeem = items.find((i) => i.id === 'c-redeem')!;
    expect(redeem).toMatchObject({
      kind: 'REDEEM',
      couponName: '精华液兑换卡',
      productName: '精华液',
      storeVisit: null,
    });

    const visit = items.find((i) => i.id === 'c-visit')!;
    expect(visit).toMatchObject({
      kind: 'STORE_VISIT',
      status: 'ISSUED',
      storeVisit: {
        orderId: 'o1',
        orderNo: 'WS20261207ABC001',
        orderStatus: 'PAID',
        storeId: 's1',
        storeName: '滨江店',
        originalAmountFen: 39800,
      },
    });
    expect(visit.storeVisit?.code).toMatch(/^WS20261207ABC001\.[0-9a-f]{32}$/);
  });

  it('到店券已过期：惰性物化 EXPIRED', async () => {
    const ctx = createCtx();
    const [redeem, visit] = await ctx.prisma.coupon.findMany();
    visit.expireAt = new Date('2020-01-01T00:00:00Z');
    ctx.prisma.coupon.findMany.mockResolvedValue([redeem, visit]);

    const items = await ctx.service.listForUser('u1');

    expect(items.find((i) => i.id === 'c-visit')?.status).toBe('EXPIRED');
    expect(ctx.prisma.coupon.updateMany).toHaveBeenCalledWith({
      where: { id: 'c-visit', status: 'ISSUED' },
      data: { status: 'EXPIRED' },
    });
  });
});

describe('CouponService.redeem（仅展示分类兜底拦截）', () => {
  it('兑换卡绑定商品属 displayOnly 分类 → 拒绝兑换', async () => {
    const prisma: any = {
      address: {
        findFirst: vi.fn(async () => ({ id: 'a1', receiver: '张三' })),
      },
      coupon: {
        findUnique: vi.fn(async () => ({
          id: 'cpn1',
          token: 'tok',
          status: 'ISSUED',
          userId: null,
          contactId: null,
          template: {
            kind: 'REDEEM',
            deletedAt: null,
            name: '门店面霜兑换卡',
            productId: 'p-store',
            product: {
              status: 'ACTIVE',
              categoryRef: { displayOnly: true },
            },
          },
        })),
      },
    };
    const service = new CouponService(prisma, {} as any, { get: vi.fn() } as any);
    await expect(service.redeem('tok', 'u1', 'a1')).rejects.toThrow('门店产品仅展示，暂不支持购买');
    expect(prisma.coupon.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          template: expect.objectContaining({
            include: expect.objectContaining({
              product: expect.objectContaining({
                include: expect.objectContaining({
                  categoryRef: { select: { displayOnly: true } },
                }),
              }),
            }),
          }),
        }),
      }),
    );
  });

  it('非 REDEEM 类型券不可走兑换卡接口，且正常 REDEEM 兑换扣库存并写 OrderItem', async () => {
    const future = new Date(Date.now() + 86400_000);
    const prisma: any = {
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
      address: {
        findFirst: vi.fn(async () => ({
          id: 'a1',
          receiver: '张三',
          phone: '13800138000',
          province: '浙江省',
          city: '杭州市',
          district: '滨江区',
          detail: '网商路1号',
        })),
      },
      coupon: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'cpn-mall',
            token: 'tok-mall',
            status: 'ISSUED',
            expireAt: future,
            template: { kind: 'MALL_DISCOUNT', deletedAt: null, name: '满减券' },
          })
          .mockResolvedValueOnce({
            id: 'cpn-ok',
            token: 'tok-ok',
            status: 'ISSUED',
            expireAt: future,
            userId: 'u1',
            claimedUserId: 'u1',
            contactId: null,
            template: {
              kind: 'REDEEM',
              deletedAt: null,
              name: '精华兑换卡',
              productId: 'p1',
              product: {
                id: 'p1',
                status: 'ACTIVE',
                stock: 5,
                categoryRef: { displayOnly: false },
              },
            },
          }),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      product: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({ id: 'p1', stock: 4 })),
      },
      productStockLog: { create: vi.fn(async () => ({ id: 'log1' })) },
      channelBinding: { findFirst: vi.fn(async () => null) },
      order: {
        create: vi.fn(async ({ data }: any) => ({ id: 'o-rdm', orderNo: data.orderNo })),
      },
      orderItem: {
        create: vi.fn(async () => ({ id: 'oi-1' })),
      },
    };
    const orderNoService: any = { generate: vi.fn(async () => 'WS-RDM-001') };
    const service = new CouponService(prisma, orderNoService, { get: vi.fn() } as any);

    await expect(service.redeem('tok-mall', 'u1', 'a1')).rejects.toThrow('该券不是兑换卡');

    const res = await service.redeem('tok-ok', 'u1', 'a1');
    expect(res.orderNo).toBe('WS-RDM-001');
    expect(prisma.product.updateMany).toHaveBeenCalled();
    expect(prisma.orderItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: 'o-rdm',
          productId: 'p1',
          quantity: 1,
          stockReserved: true,
        }),
      }),
    );
  });
});
