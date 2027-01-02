import { describe, expect, it, vi, beforeEach } from 'vitest';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MallService } from './mall.service';

/**
 * 构造带 mock 依赖的 MallService。
 * prisma 用手写 vi.fn() 对象；OrderService / WechatPayService 只 mock 用到的方法。
 */
function createMallService() {
  const address = {
    findMany: vi.fn(async () => []),
    create: vi.fn(async (args: any) => ({ id: 'a-new', ...args.data })),
    findFirst: vi.fn(async () => null),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const order = {
    count: vi.fn(async () => 0),
    findMany: vi.fn(async () => []),
    findFirst: vi.fn(async () => null),
    findUnique: vi.fn(async () => null),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const user = {
    findUnique: vi.fn(async () => null),
  };
  const contact = {
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const store = {
    findUnique: vi.fn(async () => null),
  };
  const profitSharingRule = {
    findMany: vi.fn(async () => []),
  };
  const prisma: any = {
    address,
    order,
    user,
    contact,
    store,
    profitSharingRule,
    $transaction: vi.fn(async (ops: any) => (Array.isArray(ops) ? Promise.all(ops) : ops)),
  };
  const orderService = {
    createMiniappOrder: vi.fn(async (args: any) => ({ orderNo: 'WS20260909AAAAAA', ...args })),
  };
  const settingsValues: Record<string, string> = {
    WX_PAY_BRAND_SHARING_ENABLED: 'true',
  };
  const settings = {
    get: vi.fn((key: string) => settingsValues[key]),
  };
  const wechatPayService = {
    createOrder: vi.fn(async () => 'prepay_id_demo'),
    getPayParams: vi.fn(() => ({
      timeStamp: '1700000000',
      nonceStr: 'nonce',
      package: 'prepay_id=prepay_id_demo',
      signType: 'RSA',
      paySign: 'sign',
    })),
  };

  const service = new MallService(
    prisma,
    orderService as any,
    wechatPayService as any,
    settings as any,
  );
  return {
    service,
    prisma,
    address,
    order,
    user,
    contact,
    store,
    orderService,
    wechatPayService,
    profitSharingRule,
    settingsValues,
  };
}

describe('MallService 收货地址', () => {
  let ctx: ReturnType<typeof createMallService>;

  beforeEach(() => {
    ctx = createMallService();
  });

  it('创建地址时注入 userId，不信任客户端传入', async () => {
    await ctx.service.createAddress('u1', {
      receiver: '张三',
      phone: '13800138000',
      province: '广东省',
      city: '深圳市',
      district: '南山区',
      detail: '科技园路 1 号',
    });

    expect(ctx.address.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: 'u1', receiver: '张三' }),
      }),
    );
  });

  it('手机号非法时返回 400', async () => {
    await expect(
      ctx.service.createAddress('u1', {
        receiver: '张三',
        phone: '12345',
        province: '广东省',
        city: '深圳市',
        district: '南山区',
        detail: '科技园路 1 号',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(ctx.address.create).not.toHaveBeenCalled();
  });

  it('设置默认地址时先清掉旧默认，保证唯一', async () => {
    await ctx.service.createAddress('u1', {
      receiver: '张三',
      phone: '13800138000',
      province: '广东省',
      city: '深圳市',
      district: '南山区',
      detail: '科技园路 1 号',
      isDefault: true,
    });

    expect(ctx.address.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'u1', isDefault: true }),
        data: { isDefault: false },
      }),
    );
  });

  it('更新/删除他人地址返回 404（数据隔离）', async () => {
    await expect(ctx.service.updateAddress('u1', 'a-other', { detail: '新地址' })).rejects.toThrow(
      NotFoundException,
    );
    await expect(ctx.service.deleteAddress('u1', 'a-other')).rejects.toThrow(NotFoundException);
  });

  it('删除是软删除：写 deletedAt 并摘掉默认标记', async () => {
    ctx.address.findFirst.mockResolvedValue({ id: 'a1', userId: 'u1', isDefault: true });

    await ctx.service.deleteAddress('u1', 'a1');

    expect(ctx.address.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'a1' },
        data: expect.objectContaining({ isDefault: false }),
      }),
    );
    const data = ctx.address.update.mock.calls[0][0].data;
    expect(data.deletedAt).toBeInstanceOf(Date);
  });
});

describe('MallService 订单', () => {
  let ctx: ReturnType<typeof createMallService>;

  beforeEach(() => {
    ctx = createMallService();
  });

  it('下单委托 OrderService 并注入 userId', async () => {
    const payload = { productId: 'p1', addressId: 'a1', quantity: 2 };

    const result = await ctx.service.createOrder('u1', payload);

    expect(ctx.orderService.createMiniappOrder).toHaveBeenCalledWith({
      userId: 'u1',
      productId: 'p1',
      addressId: 'a1',
      quantity: 2,
    });
    expect(result.orderNo).toMatch(/^WS\d{8}/);
  });

  it('缺 productId 时 400，不触达 OrderService', async () => {
    await expect(ctx.service.createOrder('u1', { addressId: 'a1' })).rejects.toThrow(
      BadRequestException,
    );
    expect(ctx.orderService.createMiniappOrder).not.toHaveBeenCalled();
  });

  it('OrderService 业务校验失败（商品下架等）转为 400', async () => {
    ctx.orderService.createMiniappOrder.mockRejectedValue(
      new Error('Product not found or not active'),
    );

    await expect(
      ctx.service.createOrder('u1', { productId: 'p1', addressId: 'a1' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('订单列表分页查询且限定 userId，分页字段顶层返回', async () => {
    ctx.order.count.mockResolvedValue(11);
    ctx.order.findMany.mockResolvedValue([{ orderNo: 'WS1' }]);

    const result: any = await ctx.service.listOrders('u1', { page: '2', limit: '10' });

    expect(ctx.order.count).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(ctx.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1' }, skip: 10, take: 10 }),
    );
    expect(result).toMatchObject({
      total: 11,
      page: 2,
      pageSize: 10,
      totalPages: 2,
      data: [{ orderNo: 'WS1' }],
    });
  });

  it('非法 status 过滤参数返回 400', async () => {
    await expect(ctx.service.listOrders('u1', { status: 'HACKED' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('查看他人订单返回 404（数据隔离）', async () => {
    await expect(ctx.service.getOrder('u1', 'WS-OTHER')).rejects.toThrow(NotFoundException);
  });

  it('claim：PENDING 无主单绑定当前用户，重复领取幂等', async () => {
    const unclaimed: any = {
      id: 'o1',
      orderNo: 'WS1',
      userId: null,
      status: 'PENDING',
      product: {},
    };
    ctx.order.findUnique = vi.fn(async () => unclaimed);
    const updateMany = vi.fn(async () => ({ count: 1 }));
    ctx.order.updateMany = updateMany;

    await ctx.service.claimOrder('u1', 'WS1');
    // 条件更新（并发防覆盖）：仅当单仍无主且 PENDING 时绑定
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', userId: null, status: 'PENDING' },
      data: { userId: 'u1' },
    });

    // 第二次：已是本人订单 → 幂等返回，不再 update
    unclaimed.userId = 'u1';
    await ctx.service.claimOrder('u1', 'WS1');
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('claim：已被他人领取的订单返回 403', async () => {
    ctx.order.findUnique = vi.fn(async () => ({
      id: 'o1',
      orderNo: 'WS1',
      userId: 'someone-else',
      status: 'PENDING',
      product: {},
    }));

    await expect(ctx.service.claimOrder('u1', 'WS1')).rejects.toThrow(ForbiddenException);
  });

  it('claim：OneID 订单归并——订单带 contactId 时反写 Contact.userId（仅空写）', async () => {
    const unclaimed: any = {
      id: 'o1',
      orderNo: 'WS1',
      contactId: 'c1',
      userId: null,
      status: 'PENDING',
      product: {},
    };
    ctx.order.findUnique = vi.fn(async () => unclaimed);
    ctx.order.update = vi.fn(async () => unclaimed);

    await ctx.service.claimOrder('u1', 'WS1');
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', userId: null },
      data: { userId: 'u1' },
    });
  });

  it('claim：订单无 contactId（纯小程序下单）不触达 Contact', async () => {
    ctx.order.findUnique = vi.fn(async () => ({
      id: 'o1',
      orderNo: 'WS1',
      contactId: null,
      userId: null,
      status: 'PENDING',
      product: {},
    }));
    ctx.order.update = vi.fn(async () => ({}));

    await ctx.service.claimOrder('u1', 'WS1');
    expect(ctx.contact.updateMany).not.toHaveBeenCalled();
  });

  it('claim：无主 KF_SESSION 单认领后按用户 ACTIVE 绑定补全四项归属快照', async () => {
    ctx.prisma.channelBinding = {
      findFirst: vi.fn(async () => ({
        storeId: 'st_kf',
        dealerExternalId: 2501,
        store: { id: 'st_kf', externalId: 1501, dealer: { externalId: 2501 } },
        storeStaff: { externalId: 3501, isActive: true, storeId: 'st_kf' },
      })),
    };
    ctx.order.findUnique = vi.fn(async () => ({
      id: 'o1',
      orderNo: 'WS_KF',
      source: 'KF_SESSION',
      contactId: 'c1',
      userId: null,
      status: 'PENDING',
      attributionStoreId: null,
      storeExternalId: null,
      dealerExternalId: null,
      beauticianExternalId: null,
      product: {},
    }));

    const res: any = await ctx.service.claimOrder('u1', 'WS_KF');

    expect(ctx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: {
        attributionStoreId: 'st_kf',
        storeExternalId: 1501,
        dealerExternalId: 2501,
        beauticianExternalId: 3501,
      },
    });
    expect(res).toMatchObject({
      userId: 'u1',
      attributionStoreId: 'st_kf',
      storeExternalId: 1501,
      dealerExternalId: 2501,
      beauticianExternalId: 3501,
    });
  });

  it('claim：STORE 单认领后不覆盖已冻结门店/经销商；跨店美容师不补写', async () => {
    ctx.prisma.channelBinding = {
      findFirst: vi.fn(async () => ({
        storeId: 'st_other',
        dealerExternalId: 9999,
        store: { id: 'st_other', externalId: 8888, dealer: { externalId: 9999 } },
        storeStaff: { externalId: 3601, isActive: true, storeId: 'st_other' },
      })),
    };
    ctx.order.findUnique = vi.fn(async () => ({
      id: 'o2',
      orderNo: 'WS_STORE',
      source: 'STORE',
      contactId: null,
      userId: null,
      status: 'PENDING',
      storeId: 'st_pos',
      attributionStoreId: 'st_pos',
      storeExternalId: 1601,
      dealerExternalId: 2601,
      beauticianExternalId: null,
      product: {},
    }));

    const res: any = await ctx.service.claimOrder('u1', 'WS_STORE');

    expect(ctx.order.update).not.toHaveBeenCalled();
    expect(res).toMatchObject({
      userId: 'u1',
      attributionStoreId: 'st_pos',
      storeExternalId: 1601,
      dealerExternalId: 2601,
      beauticianExternalId: null,
    });
  });

  it('claim：STORE 单认领后同店美容师空写补全', async () => {
    ctx.prisma.channelBinding = {
      findFirst: vi.fn(async () => ({
        storeId: 'st_pos',
        dealerExternalId: 9999,
        store: { id: 'st_pos', externalId: 1601, dealer: { externalId: 2601 } },
        storeStaff: { externalId: 3601, isActive: true, storeId: 'st_pos' },
      })),
    };
    ctx.order.findUnique = vi.fn(async () => ({
      id: 'o2',
      orderNo: 'WS_STORE',
      source: 'STORE',
      contactId: null,
      userId: null,
      status: 'PENDING',
      storeId: 'st_pos',
      attributionStoreId: 'st_pos',
      storeExternalId: 1601,
      dealerExternalId: 2601,
      beauticianExternalId: null,
      product: {},
    }));

    const res: any = await ctx.service.claimOrder('u1', 'WS_STORE');

    expect(ctx.order.update).toHaveBeenCalledWith({
      where: { id: 'o2' },
      data: { beauticianExternalId: 3601 },
    });
    expect(res).toMatchObject({
      userId: 'u1',
      attributionStoreId: 'st_pos',
      storeExternalId: 1601,
      dealerExternalId: 2601,
      beauticianExternalId: 3601,
    });
  });

  it('claim：补写归属快照查询异常时容错降级，不阻塞正常认领返回', async () => {
    ctx.prisma.channelBinding = {
      findFirst: vi.fn(async () => {
        throw new Error('transient db timeout');
      }),
    };
    ctx.order.findUnique = vi.fn(async () => ({
      id: 'o3',
      orderNo: 'WS_ERR',
      source: 'KF_SESSION',
      contactId: null,
      userId: null,
      status: 'PENDING',
      attributionStoreId: null,
      storeExternalId: null,
      dealerExternalId: null,
      beauticianExternalId: null,
      product: {},
    }));

    const res: any = await ctx.service.claimOrder('u1', 'WS_ERR');

    expect(res.userId).toBe('u1');
    expect(ctx.order.update).not.toHaveBeenCalled();
  });
});

describe('MallService 支付', () => {
  let ctx: ReturnType<typeof createMallService>;

  beforeEach(() => {
    ctx = createMallService();
  });

  it('prepay 返回 uni.requestPayment 所需参数', async () => {
    ctx.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS20260909AAAAAA',
      status: 'PENDING',
      totalAmountFen: 9900,
      expireAt: new Date(Date.now() + 60_000),
      product: { name: '测试商品' },
      items: [],
    });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });

    const result: any = await ctx.service.prepay('u1', 'WS20260909AAAAAA');

    expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'o1',
        orderNo: 'WS20260909AAAAAA',
        amount: 9900,
        openid: 'o-x',
      }),
    );
    expect(result).toMatchObject({
      orderNo: 'WS20260909AAAAAA',
      totalAmountFen: 9900,
      package: 'prepay_id=prepay_id_demo',
    });
  });

  it('prepay 后写入订单收款特约商户号快照（partner 模式）', async () => {
    ctx.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS20260909AAAAAA',
      status: 'PENDING',
      totalAmountFen: 9900,
      expireAt: new Date(Date.now() + 60_000),
      product: { name: '测试商品' },
      items: [],
    });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });
    (ctx.wechatPayService as any).getActiveSubMchid = vi.fn(() => '1900000100');

    const result: any = await ctx.service.prepay('u1', 'WS20260909AAAAAA');

    expect(ctx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { paySubMchid: '1900000100' },
    });
    expect(result.package).toBe('prepay_id=prepay_id_demo');
  });

  it('direct 模式（getActiveSubMchid 为空或无该方法）不写 paySubMchid 快照', async () => {
    ctx.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS20260909AAAAAA',
      status: 'PENDING',
      totalAmountFen: 9900,
      expireAt: new Date(Date.now() + 60_000),
      product: { name: '测试商品' },
      items: [],
    });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });

    await ctx.service.prepay('u1', 'WS20260909AAAAAA');

    expect(ctx.order.update).not.toHaveBeenCalled();
  });

  it('快照写入失败不阻塞预支付', async () => {
    ctx.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS20260909AAAAAA',
      status: 'PENDING',
      totalAmountFen: 9900,
      expireAt: new Date(Date.now() + 60_000),
      product: { name: '测试商品' },
      items: [],
    });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });
    ctx.order.update.mockRejectedValueOnce(new Error('db error'));
    (ctx.wechatPayService as any).getActiveSubMchid = vi.fn(() => '1900000100');

    const result: any = await ctx.service.prepay('u1', 'WS20260909AAAAAA');

    expect(result.package).toBe('prepay_id=prepay_id_demo');
  });

  it('非 PENDING 订单拒绝支付', async () => {
    ctx.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS1',
      status: 'PAID',
      totalAmountFen: 100,
      product: { name: 'x' },
    });

    await expect(ctx.service.prepay('u1', 'WS1')).rejects.toThrow(BadRequestException);
    expect(ctx.wechatPayService.createOrder).not.toHaveBeenCalled();
  });

  it('过期订单拒绝支付', async () => {
    ctx.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS1',
      status: 'PENDING',
      totalAmountFen: 100,
      expireAt: new Date(Date.now() - 1000),
      product: { name: 'x' },
    });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });

    await expect(ctx.service.prepay('u1', 'WS1')).rejects.toThrow('订单已超时未支付');
  });

  it('用户无 openid 时拒绝支付', async () => {
    ctx.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS1',
      status: 'PENDING',
      totalAmountFen: 100,
      expireAt: new Date(Date.now() + 60_000),
      product: { name: 'x' },
    });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', openid: '' });

    await expect(ctx.service.prepay('u1', 'WS1')).rejects.toThrow('openid');
  });

  it('仅展示分类商品订单拒绝预支付（STORE 到店自提单除外）', async () => {
    ctx.order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS1',
      source: 'MINIAPP',
      status: 'PENDING',
      totalAmountFen: 100,
      expireAt: new Date(Date.now() + 60_000),
      product: { name: '门店面霜', categoryRef: { displayOnly: true } },
      items: [],
    });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });

    await expect(ctx.service.prepay('u1', 'WS1')).rejects.toThrow('门店产品仅展示，暂不支持购买');
    expect(ctx.wechatPayService.createOrder).not.toHaveBeenCalled();

    // STORE 到店收银台单（门店产品到店购买）放行
    ctx.order.findFirst.mockResolvedValue({
      id: 'o2',
      orderNo: 'WS2',
      source: 'STORE',
      status: 'PENDING',
      totalAmountFen: 100,
      expireAt: new Date(Date.now() + 60_000),
      product: { name: '门店面霜', categoryRef: { displayOnly: true } },
      items: [],
    });
    const result: any = await ctx.service.prepay('u1', 'WS2');
    expect(result.orderNo).toBe('WS2');
    expect(ctx.wechatPayService.createOrder).toHaveBeenCalled();
  });

  describe('订单级收款方路由（分账规则 payeeType 驱动）', () => {
    const BRAND_MCH = '1900000100';
    const STORE_MCH = '1900000888';

    function rule(overrides: Record<string, unknown> = {}) {
      return {
        id: 'r1',
        scope: 'DEFAULT',
        category: null,
        productId: null,
        payeeType: 'STORE',
        dealerRateBps: 2000,
        storeRateBps: 0,
        beauticianRateBps: 0,
        brandRateBps: 1000,
        enabled: true,
        effectiveFrom: null,
        effectiveTo: null,
        ...overrides,
      };
    }

    function mockPartner(rules: any[] = []) {
      (ctx.wechatPayService as any).getMode = vi.fn(() => 'partner');
      (ctx.wechatPayService as any).getActiveSubMchid = vi.fn(() => BRAND_MCH);
      ctx.prisma.profitSharingRule.findMany.mockResolvedValue(rules);
    }

    function mockDirect() {
      (ctx.wechatPayService as any).getMode = vi.fn(() => 'direct');
      (ctx.wechatPayService as any).getActiveSubMchid = vi.fn(() => null);
    }

    function mockOrder(extra: Record<string, unknown> = {}) {
      ctx.order.findFirst.mockResolvedValue({
        id: 'o1',
        orderNo: 'WS1',
        status: 'PENDING',
        totalAmountFen: 9900,
        expireAt: new Date(Date.now() + 60_000),
        product: { name: '测试商品', category: '精华' },
        productId: 'p1',
        items: [],
        attributionStoreId: null,
        storeExternalId: null,
        ...extra,
      });
      ctx.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });
    }

    it('未命中任何规则：一律品牌户收款，不查归属门店', async () => {
      mockPartner([]);
      mockOrder({ attributionStoreId: 'store_1' });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.prisma.profitSharingRule.findMany).toHaveBeenCalledWith({
        where: { enabled: true },
      });
      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: BRAND_MCH }),
      );
      expect(ctx.order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { paySubMchid: BRAND_MCH },
      });
      expect(ctx.store.findUnique).not.toHaveBeenCalled();
    });

    it('规则 BRAND：品牌户收款，不查归属门店', async () => {
      mockPartner([rule({ payeeType: 'BRAND' })]);
      mockOrder({ attributionStoreId: 'store_1' });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: BRAND_MCH }),
      );
      expect(ctx.store.findUnique).not.toHaveBeenCalled();
    });

    it('规则 STORE + 独立门店有商户号：门店商户号收款并写入快照', async () => {
      mockPartner([rule()]);
      mockOrder({ attributionStoreId: 'store_1' });
      ctx.store.findUnique.mockResolvedValue({
        id: 'store_1',
        merchant: { subMchid: STORE_MCH, isDirectOperated: false },
      });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.store.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'store_1' } }),
      );
      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: STORE_MCH }),
      );
      expect(ctx.order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { paySubMchid: STORE_MCH },
      });
    });

    it('普通服务商分账模式（品牌分账关闭）：规则 STORE 忽略门店独立收款，回落品牌子商户并告警', async () => {
      mockPartner([rule()]);
      ctx.settingsValues.WX_PAY_BRAND_SHARING_ENABLED = 'false';
      mockOrder({ attributionStoreId: 'store_1' });
      ctx.store.findUnique.mockResolvedValue({
        id: 'store_1',
        merchant: { subMchid: STORE_MCH, isDirectOperated: false },
      });
      const warnSpy = vi.spyOn((ctx.service as any).logger, 'warn').mockImplementation(() => {});

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: BRAND_MCH }),
      );
      expect(ctx.order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { paySubMchid: BRAND_MCH },
      });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('BRAND_SHARING_DISABLED'));
      warnSpy.mockRestore();
    });

    it('规则命中优先级 PRODUCT > CATEGORY > DEFAULT：按商品命中 STORE 规则', async () => {
      mockPartner([
        rule({ id: 'default', scope: 'DEFAULT', payeeType: 'BRAND' }),
        rule({ id: 'cat', scope: 'CATEGORY', category: '精华', payeeType: 'BRAND' }),
        rule({ id: 'prod', scope: 'PRODUCT', productId: 'p1', payeeType: 'STORE' }),
      ]);
      mockOrder({ attributionStoreId: 'store_1' });
      ctx.store.findUnique.mockResolvedValue({
        id: 'store_1',
        merchant: { subMchid: STORE_MCH, isDirectOperated: false },
      });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: STORE_MCH }),
      );
    });

    it('按商品类目命中 CATEGORY STORE 规则', async () => {
      mockPartner([
        rule({ id: 'default', scope: 'DEFAULT', payeeType: 'BRAND' }),
        rule({ id: 'cat', scope: 'CATEGORY', category: '精华', payeeType: 'STORE' }),
      ]);
      mockOrder({ productId: 'p9', attributionStoreId: 'store_1' });
      ctx.store.findUnique.mockResolvedValue({
        id: 'store_1',
        merchant: { subMchid: STORE_MCH, isDirectOperated: false },
      });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: STORE_MCH }),
      );
    });

    it('规则未生效（未到生效期）：按未命中规则回落品牌户', async () => {
      mockPartner([
        rule({
          payeeType: 'STORE',
          effectiveFrom: new Date(Date.now() + 24 * 3600 * 1000),
        }),
      ]);
      mockOrder({ attributionStoreId: 'store_1' });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: BRAND_MCH }),
      );
      expect(ctx.store.findUnique).not.toHaveBeenCalled();
    });

    it('规则 STORE + storeExternalId 命中门店：同样走门店商户号', async () => {
      mockPartner([rule()]);
      mockOrder({ attributionStoreId: null, storeExternalId: 42 });
      ctx.store.findUnique.mockResolvedValue({
        id: 'store_42',
        merchant: { subMchid: STORE_MCH, isDirectOperated: false },
      });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.store.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { externalId: 42 } }),
      );
      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: STORE_MCH }),
      );
    });

    it('规则 STORE + 直营同主体店：回落品牌户', async () => {
      mockPartner([rule()]);
      mockOrder({ attributionStoreId: 'store_2' });
      ctx.store.findUnique.mockResolvedValue({
        id: 'store_2',
        merchant: { subMchid: STORE_MCH, isDirectOperated: true },
      });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: BRAND_MCH }),
      );
      expect(ctx.order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { paySubMchid: BRAND_MCH },
      });
    });

    it('规则 STORE + 无门店归属：回落品牌户、不查门店', async () => {
      mockPartner([rule()]);
      mockOrder();

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.store.findUnique).not.toHaveBeenCalled();
      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: BRAND_MCH }),
      );
      expect(ctx.order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { paySubMchid: BRAND_MCH },
      });
    });

    it('规则 STORE + 归属门店缺商户号：回落品牌户并告警', async () => {
      mockPartner([rule()]);
      mockOrder({ attributionStoreId: 'store_3' });
      ctx.store.findUnique.mockResolvedValue({
        id: 'store_3',
        merchant: { subMchid: null, isDirectOperated: false },
      });
      const warnSpy = vi.spyOn((ctx.service as any).logger, 'warn').mockImplementation(() => {});

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: BRAND_MCH }),
      );
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('STORE_MERCHANT_MISSING'));
    });

    it('direct 模式零变化：不查规则、不查门店、不传 subMchid、不写快照', async () => {
      mockDirect();
      mockOrder({ attributionStoreId: 'store_1' });

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.prisma.profitSharingRule.findMany).not.toHaveBeenCalled();
      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.not.objectContaining({ subMchid: expect.anything() }),
      );
      expect(ctx.order.update).not.toHaveBeenCalled();
      expect(ctx.store.findUnique).not.toHaveBeenCalled();
    });

    it('规则查询异常：不阻塞支付，回落品牌户并告警', async () => {
      mockPartner();
      ctx.prisma.profitSharingRule.findMany.mockRejectedValue(new Error('db down'));
      mockOrder({ attributionStoreId: 'store_1' });
      const warnSpy = vi.spyOn((ctx.service as any).logger, 'warn').mockImplementation(() => {});

      await ctx.service.prepay('u1', 'WS1');

      expect(ctx.wechatPayService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ subMchid: BRAND_MCH }),
      );
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('db down'));
    });
  });
});

describe('MallService.prepay 积分换购单', () => {
  it('POINTS_REDEEM 单（product null）账单文案回落礼品名，不再 TypeError', async () => {
    const { service, prisma, order, user, wechatPayService } = createMallService();
    order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS1',
      status: 'PENDING',
      totalAmountFen: 990,
      expireAt: new Date(Date.now() + 60_000),
      product: null,
      gift: { name: '试用装' },
      items: [],
    });
    user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });

    await service.prepay('u1', 'WS1');

    expect(wechatPayService.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 990, description: '试用装' }),
    );
  });

  it('无商品且无礼品时账单文案兜底「商品」', async () => {
    const { service, order, user, wechatPayService } = createMallService();
    order.findFirst.mockResolvedValue({
      id: 'o1',
      orderNo: 'WS1',
      status: 'PENDING',
      totalAmountFen: 100,
      expireAt: new Date(Date.now() + 60_000),
      product: null,
      gift: null,
      items: [],
    });
    user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o-x' });

    await service.prepay('u1', 'WS1');

    expect(wechatPayService.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ description: '商品' }),
    );
  });
});
