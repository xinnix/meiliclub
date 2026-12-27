import { describe, expect, it, vi } from 'vitest';
import {
  INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT,
  INVENTORY_LOW_STOCK_THRESHOLD_KEY,
} from '@meiliclub/shared';
import { InventoryService } from './inventory.service';

function productRow(over: Record<string, any> = {}) {
  return {
    id: 'p1',
    name: '精华液',
    slug: 'essence',
    coverImage: null,
    categoryId: 'c1',
    category: '精华',
    status: 'ACTIVE',
    stock: 10,
    lowStockThreshold: null,
    updatedAt: new Date('2027-01-01T00:00:00Z'),
    categoryRef: { name: '精华' },
    ...over,
  };
}

function createService(
  opts: {
    products?: any[];
    logs?: any[];
    thresholdSetting?: string;
    settings?: any;
  } = {},
) {
  const prisma: any = {
    product: {
      findMany: vi.fn(async () => opts.products ?? []),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    productStockLog: {
      findMany: vi.fn(async () => opts.logs ?? []),
      create: vi.fn(async ({ data }: any) => ({ id: 'log1', ...data })),
      count: vi.fn(async () => (opts.logs ?? []).length),
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const settings: any = opts.settings ?? {
    get: vi.fn((key: string) =>
      key === INVENTORY_LOW_STOCK_THRESHOLD_KEY ? opts.thresholdSetting : undefined,
    ),
    setMany: vi.fn(async () => undefined),
  };
  const service = new InventoryService(prisma, settings);
  return { service, prisma, settings };
}

describe('InventoryService.list', () => {
  it('四态判定：OUT/LOW/NORMAL/UNLIMITED，阈值优先级 商品级 > 全局 > 默认 5', async () => {
    const { service } = createService({
      thresholdSetting: '5',
      products: [
        productRow({ id: 'out', stock: 0 }),
        productRow({ id: 'low', stock: 3 }),
        productRow({ id: 'normal', stock: 10 }),
        productRow({ id: 'unlimited', stock: null }),
        // 商品级阈值 20 覆盖全局 5 → stock 10 判 LOW
        productRow({ id: 'product-low', stock: 10, lowStockThreshold: 20 }),
        // 商品级阈值 2 覆盖全局 5 → stock 3 判 NORMAL
        productRow({ id: 'product-normal', stock: 3, lowStockThreshold: 2 }),
      ],
    });

    const res = await service.list();
    const byId = Object.fromEntries(res.list.map((r) => [r.id, r]));
    expect(byId.out.stockState).toBe('OUT');
    expect(byId.out.isLow).toBe(false);
    expect(byId.low.stockState).toBe('LOW');
    expect(byId.low.isLow).toBe(true);
    expect(byId.low.effectiveThreshold).toBe(5);
    expect(byId.normal.stockState).toBe('NORMAL');
    expect(byId.unlimited.stockState).toBe('UNLIMITED');
    expect(byId['product-low'].stockState).toBe('LOW');
    expect(byId['product-low'].effectiveThreshold).toBe(20);
    expect(byId['product-normal'].stockState).toBe('NORMAL');
    expect(byId['product-normal'].effectiveThreshold).toBe(2);
  });

  it('全局阈值缺失/非法回退默认 5', () => {
    expect(createService({ thresholdSetting: undefined }).service.getGlobalThreshold()).toBe(
      INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT,
    );
    expect(createService({ thresholdSetting: 'abc' }).service.getGlobalThreshold()).toBe(5);
    expect(createService({ thresholdSetting: '0' }).service.getGlobalThreshold()).toBe(5);
    expect(createService({ thresholdSetting: '-3' }).service.getGlobalThreshold()).toBe(5);
    expect(createService({ thresholdSetting: '8' }).service.getGlobalThreshold()).toBe(8);
  });

  it('筛选 keyword（名称/分类）、categoryId、stockState、status；summary 始终全量口径', async () => {
    const { service } = createService({
      thresholdSetting: '5',
      products: [
        productRow({ id: 'p1', name: '水光精华', category: '精华', stock: 0 }),
        productRow({
          id: 'p2',
          name: '面霜',
          category: '面霜',
          categoryId: 'c2',
          categoryRef: { name: '面霜' },
          stock: 3,
        }),
        productRow({
          id: 'p3',
          name: '眼霜',
          category: '眼部',
          categoryId: 'c3',
          categoryRef: { name: '眼部' },
          stock: null,
          status: 'DRAFT',
        }),
      ],
    });

    const byKeyword = await service.list({ keyword: '精华' });
    expect(byKeyword.list.map((r) => r.id)).toEqual(['p1']);
    expect(byKeyword.total).toBe(1);

    const byCategoryText = await service.list({ keyword: '面霜' });
    expect(byCategoryText.list.map((r) => r.id)).toEqual(['p2']);

    const byCategoryId = await service.list({ categoryId: 'c2' });
    expect(byCategoryId.list.map((r) => r.id)).toEqual(['p2']);

    const byState = await service.list({ stockState: 'OUT' });
    expect(byState.list.map((r) => r.id)).toEqual(['p1']);

    const all = await service.list({ stockState: 'ALL' });
    expect(all.total).toBe(3);

    const byStatus = await service.list({ status: 'DRAFT' });
    expect(byStatus.list.map((r) => r.id)).toEqual(['p3']);

    // summary 恒为全量未软删商品口径（不随筛选变化）
    for (const res of [byKeyword, byState, byStatus]) {
      expect(res.summary).toEqual({
        totalProducts: 3,
        outCount: 1,
        lowCount: 1,
        unlimitedCount: 1,
      });
    }
  });

  it('排序：售罄 → 低库存 → 正常 → 不限；同组库存升序、updatedAt 降序', async () => {
    const { service } = createService({
      thresholdSetting: '5',
      products: [
        productRow({ id: 'unlimited', stock: null }),
        productRow({ id: 'normal', stock: 10 }),
        productRow({ id: 'low5', stock: 5 }),
        productRow({ id: 'low2', stock: 2 }),
        productRow({ id: 'out', stock: 0 }),
      ],
    });
    const res = await service.list();
    expect(res.list.map((r) => r.id)).toEqual(['out', 'low2', 'low5', 'normal', 'unlimited']);
  });

  it('分页 page/pageSize（pageSize 上限 100）', async () => {
    const products = Array.from({ length: 5 }, (_, i) =>
      productRow({ id: `p${i}`, stock: 10 + i }),
    );
    const { service } = createService({ products });
    const res = await service.list({ page: 2, pageSize: 2 });
    expect(res.total).toBe(5);
    expect(res.page).toBe(2);
    expect(res.pageSize).toBe(2);
    expect(res.list).toHaveLength(2);
  });

  it('最近一条人工调整（ADJUST_SET/ADJUST_DELTA）带操作人与时间', async () => {
    const createdAt = new Date('2027-01-02T03:04:05Z');
    const { service, prisma } = createService({
      products: [productRow({ id: 'p1' })],
      logs: [
        {
          productId: 'p1',
          createdAt,
          operator: { firstName: '三', lastName: '张', username: 'zhang' },
        },
      ],
    });
    const res = await service.list();
    expect(prisma.productStockLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId: { in: ['p1'] }, type: { in: ['ADJUST_SET', 'ADJUST_DELTA'] } },
      }),
    );
    expect(res.list[0].lastAdjustment).toEqual({
      createdAt,
      operatorName: '三 张',
    });
  });
});

describe('InventoryService.adjust', () => {
  function setupAdjust(
    over: {
      stock?: number | null;
      updateCounts?: number[];
      retriesStock?: Array<number | null>;
      deletedAt?: Date | null;
    } = {},
  ) {
    const { service, prisma } = createService({ settings: { get: vi.fn(), setMany: vi.fn() } });
    const stockQueue = over.retriesStock ?? [over.stock === undefined ? 5 : over.stock];
    let readIdx = 0;
    prisma.product.findUnique.mockImplementation(async () => ({
      id: 'p1',
      stock: stockQueue[Math.min(readIdx++, stockQueue.length - 1)],
      deletedAt: over.deletedAt ?? null,
    }));
    const counts = over.updateCounts ?? [1];
    let hitIdx = 0;
    prisma.product.updateMany.mockImplementation(async () => ({
      count: counts[Math.min(hitIdx++, counts.length - 1)],
    }));
    return { service, prisma };
  }

  it('SET 正常：更新 stock 并写 ADJUST_SET 流水（before/after/delta/reason/note/operator）', async () => {
    const { service, prisma } = setupAdjust({ stock: 5 });
    const result = await service.adjust(
      { productId: 'p1', mode: 'SET', quantity: 12, reason: '盘盈', note: ' 月末盘点 ' },
      'admin1',
    );

    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', deletedAt: null, stock: 5 },
      data: { stock: 12, updatedById: 'admin1' },
    });
    expect(result.afterStock).toBe(12);
    expect(prisma.productStockLog.create).toHaveBeenCalledWith({
      data: {
        productId: 'p1',
        type: 'ADJUST_SET',
        delta: 7,
        beforeStock: 5,
        afterStock: 12,
        reason: '盘盈',
        note: '月末盘点',
        operatorId: 'admin1',
      },
    });
  });

  it('SET 从不限（null）改为具体数：delta 取 after，beforeStock=null', async () => {
    const { service, prisma } = setupAdjust({ stock: null });
    await service.adjust(
      { productId: 'p1', mode: 'SET', quantity: 8, reason: '期初盘点' },
      'admin1',
    );
    expect(prisma.productStockLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'ADJUST_SET',
        delta: 8,
        beforeStock: null,
        afterStock: 8,
      }),
    });
  });

  it('SET 乐观锁：CAS 未命中时重读重试并成功', async () => {
    const { service, prisma } = setupAdjust({ updateCounts: [0, 1], retriesStock: [5, 6] });
    const result = await service.adjust(
      { productId: 'p1', mode: 'SET', quantity: 10, reason: '盘亏' },
      'admin1',
    );
    expect(prisma.product.updateMany).toHaveBeenCalledTimes(2);
    expect(result.beforeStock).toBe(6);
    expect(result.afterStock).toBe(10);
    expect(prisma.productStockLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ delta: 4, beforeStock: 6, afterStock: 10 }),
    });
  });

  it('SET 连续 3 次 CAS 未命中抛冲突错误', async () => {
    const { service } = setupAdjust({ updateCounts: [0] });
    await expect(
      service.adjust({ productId: 'p1', mode: 'SET', quantity: 10, reason: '盘亏' }),
    ).rejects.toMatchObject({ errorCode: 'ERR_7106' });
  });

  it('SET 非法值拒绝：负数 / 非整数 / 空原因', async () => {
    const { service } = setupAdjust();
    await expect(
      service.adjust({ productId: 'p1', mode: 'SET', quantity: -1, reason: '盘亏' }),
    ).rejects.toMatchObject({ errorCode: 'ERR_7102' });
    await expect(
      service.adjust({ productId: 'p1', mode: 'SET', quantity: 1.5, reason: '盘亏' }),
    ).rejects.toMatchObject({ errorCode: 'ERR_7102' });
    await expect(
      service.adjust({ productId: 'p1', mode: 'SET', quantity: 1, reason: '   ' }),
    ).rejects.toMatchObject({ errorCode: 'ERR_7103' });
  });

  it('商品不存在或已软删拒绝', async () => {
    const { service } = setupAdjust({ deletedAt: new Date() });
    await expect(
      service.adjust({ productId: 'p1', mode: 'SET', quantity: 1, reason: '盘亏' }),
    ).rejects.toMatchObject({ errorCode: 'ERR_7101' });
  });

  it('DELTA 正常：原子 increment 写 ADJUST_DELTA 流水（delta=quantity）', async () => {
    const { service, prisma } = setupAdjust({ stock: 5 });
    const result = await service.adjust(
      { productId: 'p1', mode: 'DELTA', quantity: -3, reason: '损耗' },
      'admin1',
    );
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', deletedAt: null, stock: 5 },
      data: { stock: { increment: -3 }, updatedById: 'admin1' },
    });
    expect(result.beforeStock).toBe(5);
    expect(result.afterStock).toBe(2);
    expect(prisma.productStockLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'ADJUST_DELTA',
        delta: -3,
        beforeStock: 5,
        afterStock: 2,
        reason: '损耗',
      }),
    });
  });

  it('DELTA 调整后为负拒绝：库存不足，调整后不能为负数', async () => {
    const { service, prisma } = setupAdjust({ stock: 2 });
    await expect(
      service.adjust({ productId: 'p1', mode: 'DELTA', quantity: -3, reason: '损耗' }),
    ).rejects.toMatchObject({ errorCode: 'ERR_7105' });
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
  });

  it('DELTA 对不限库存（stock=null）拒绝：未设置库存的商品请先用盘点设置', async () => {
    const { service } = setupAdjust({ stock: null });
    await expect(
      service.adjust({ productId: 'p1', mode: 'DELTA', quantity: 3, reason: '采购入库' }),
    ).rejects.toMatchObject({ errorCode: 'ERR_7104' });
  });

  it('DELTA quantity=0 拒绝', async () => {
    const { service } = setupAdjust({ stock: 5 });
    await expect(
      service.adjust({ productId: 'p1', mode: 'DELTA', quantity: 0, reason: '采购入库' }),
    ).rejects.toMatchObject({ errorCode: 'ERR_7102' });
  });

  it('DELTA 并发 CAS：未命中时重读最新库存并重试', async () => {
    const { service, prisma } = setupAdjust({ updateCounts: [0, 1], retriesStock: [5, 8] });
    const result = await service.adjust(
      { productId: 'p1', mode: 'DELTA', quantity: 1, reason: '采购入库' },
      'admin1',
    );
    expect(prisma.product.updateMany).toHaveBeenCalledTimes(2);
    expect(result.beforeStock).toBe(8);
    expect(result.afterStock).toBe(9);
  });
});

describe('InventoryService.logs', () => {
  it('按筛选条件分页查询：productId/type/from/to + createdAt id 倒序', async () => {
    const createdAt = new Date('2027-01-02T00:00:00Z');
    const logs = [
      {
        id: 'l1',
        productId: 'p1',
        product: { name: '精华液' },
        type: 'RESERVE',
        delta: -2,
        beforeStock: 5,
        afterStock: 3,
        orderId: 'o1',
        orderNo: 'WS1',
        reason: '下单预扣',
        note: null,
        operatorId: null,
        operator: null,
        createdAt,
      },
    ];
    const { service, prisma } = createService({ logs });
    const res = await service.logs({
      productId: 'p1',
      type: 'RESERVE',
      from: '2027-01-01T00:00:00Z',
      to: '2027-01-03T00:00:00Z',
      page: 2,
      pageSize: 10,
    });
    expect(prisma.productStockLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          productId: 'p1',
          type: 'RESERVE',
          createdAt: {
            gte: new Date('2027-01-01T00:00:00Z'),
            lte: new Date('2027-01-03T00:00:00Z'),
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(res.total).toBe(1);
    expect(res.page).toBe(2);
    expect(res.list[0]).toMatchObject({
      id: 'l1',
      productName: '精华液',
      orderNo: 'WS1',
      delta: -2,
      operatorName: null,
    });
  });
});

describe('InventoryService settings', () => {
  it('getSettings 返回全局阈值（默认 5）', () => {
    expect(createService().service.getSettings()).toEqual({ lowStockThreshold: 5 });
    expect(createService({ thresholdSetting: '9' }).service.getSettings()).toEqual({
      lowStockThreshold: 9,
    });
  });

  it('updateSettings 校验正整数并写入 inventory 分组', async () => {
    const { service, settings } = createService();
    const res = await service.updateSettings({ lowStockThreshold: 12 });
    expect(res).toEqual({ lowStockThreshold: 12 });
    expect(settings.setMany).toHaveBeenCalledWith('inventory', {
      [INVENTORY_LOW_STOCK_THRESHOLD_KEY]: '12',
    });

    await expect(service.updateSettings({ lowStockThreshold: 0 })).rejects.toMatchObject({
      errorCode: 'ERR_7107',
    });
    await expect(service.updateSettings({ lowStockThreshold: -1 })).rejects.toMatchObject({
      errorCode: 'ERR_7107',
    });
    await expect(service.updateSettings({ lowStockThreshold: 1.5 })).rejects.toMatchObject({
      errorCode: 'ERR_7107',
    });
  });
});
