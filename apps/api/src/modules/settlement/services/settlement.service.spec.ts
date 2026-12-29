import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictException, ValidationException } from '../../../core/exceptions';
import { SettlementService } from './settlement.service';

function orderRow(overrides: Record<string, any> = {}) {
  return {
    id: 'o1',
    orderNo: 'WS20261216AAAAAA',
    source: 'MINIAPP',
    status: 'COMPLETED',
    totalAmountFen: 10000,
    attributionStoreId: 'store1',
    storeExternalId: 101,
    dealerExternalId: 201,
    productId: 'p1',
    product: { id: 'p1', category: '精华' },
    paySubMchid: null,
    items: [],
    settlementRecord: null,
    ...overrides,
  };
}

function ruleInput(input: { scope: 'DEFAULT' | 'CATEGORY' | 'PRODUCT'; [key: string]: any }) {
  return {
    dealerRateBps: 0,
    storeRateBps: 0,
    beauticianRateBps: 0,
    brandRateBps: 0,
    ...input,
  } as any;
}

function createHarness(
  settingsMap: Record<string, string | undefined> = {},
  profitSharingNotify?: { notifyLedgerRecorded: (...args: any[]) => Promise<void> },
) {
  const prisma: any = {
    profitSharingRule: {
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'rule-new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
    },
    profitSharingLedger: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      aggregate: vi.fn(async () => ({ _sum: {} })),
      create: vi.fn(async ({ data }: any) => ({ id: 'ledger1', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({
        id: 'l1',
        orderId: where.orderId,
        ...data,
      })),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    settlementStatement: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      upsert: vi.fn(async ({ create }: any) => ({ id: 'stmt1', ...create })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
    },
    order: {
      findUnique: vi.fn(async () => orderRow()),
      findMany: vi.fn(async () => []),
    },
    dealer: {
      findUnique: vi.fn(async () => ({ id: 'dl1' })),
      findMany: vi.fn(async () => []),
    },
    store: {
      findUnique: vi.fn(async () => ({ id: 'store1' })),
      findMany: vi.fn(async () => []),
    },
    merchant: {
      findUnique: vi.fn(async () => ({ id: 'm1' })),
    },
    storeStaff: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
    },
    staffAccount: {
      findMany: vi.fn(async () => []),
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  // 既有 STORE 规则用例按连锁品牌分账模式跑；普通模式用例显式覆盖为 false
  // 既有记账金额断言按 fee=0 口径（不扣手续费）；手续费专项用例显式传 PROFIT_SHARING_FEE_BPS
  const mergedSettings: Record<string, string | undefined> = {
    WX_PAY_BRAND_SHARING_ENABLED: 'true',
    ...('PROFIT_SHARING_FEE_BPS' in settingsMap ? {} : { PROFIT_SHARING_FEE_BPS: '0' }),
    ...settingsMap,
  };
  const settings = { get: vi.fn((key: string) => mergedSettings[key]) };
  const service = new SettlementService(prisma, settings as any, profitSharingNotify as any);
  return { service, prisma, settings };
}

describe('SettlementService.getCapBps', () => {
  it('缺省 5000；配置值优先；非法回退默认', () => {
    expect(createHarness().service.getCapBps()).toBe(5000);
    expect(createHarness({ PROFIT_SHARING_CAP_BPS: '3000' }).service.getCapBps()).toBe(3000);
    expect(createHarness({ PROFIT_SHARING_CAP_BPS: 'abc' }).service.getCapBps()).toBe(5000);
    expect(createHarness({ PROFIT_SHARING_CAP_BPS: '-1' }).service.getCapBps()).toBe(5000);
  });
});

describe('SettlementService.getFeeRateBps', () => {
  it('缺省 60（0.6%）；配置值优先；0 合法；非法回退默认；超上限截断 10000', () => {
    expect(createHarness({ PROFIT_SHARING_FEE_BPS: undefined }).service.getFeeRateBps()).toBe(60);
    expect(createHarness({ PROFIT_SHARING_FEE_BPS: '0' }).service.getFeeRateBps()).toBe(0);
    expect(createHarness({ PROFIT_SHARING_FEE_BPS: '60' }).service.getFeeRateBps()).toBe(60);
    expect(createHarness({ PROFIT_SHARING_FEE_BPS: '200' }).service.getFeeRateBps()).toBe(200);
    expect(createHarness({ PROFIT_SHARING_FEE_BPS: 'abc' }).service.getFeeRateBps()).toBe(60);
    expect(createHarness({ PROFIT_SHARING_FEE_BPS: '-1' }).service.getFeeRateBps()).toBe(60);
    expect(createHarness({ PROFIT_SHARING_FEE_BPS: '20000' }).service.getFeeRateBps()).toBe(10000);
  });
});

describe('SettlementService 规则 CRUD 与校验', () => {
  let ctx: ReturnType<typeof createHarness>;
  beforeEach(() => {
    ctx = createHarness();
  });

  it('创建规则：payeeType 缺省 BRAND、收款方列（品牌）归一化归零、默认 enabled=true、记录操作人', async () => {
    const result = await ctx.service.createRule(
      ruleInput({
        scope: 'DEFAULT',
        dealerRateBps: 1000,
        storeRateBps: 500,
        beauticianRateBps: 300,
        brandRateBps: 200,
        category: null,
        productId: null,
      }),
      'admin1',
    );
    expect(ctx.prisma.profitSharingRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scope: 'DEFAULT',
        category: null,
        productId: null,
        payeeType: 'BRAND',
        dealerRateBps: 1000,
        storeRateBps: 500,
        beauticianRateBps: 300,
        brandRateBps: 0,
        enabled: true,
        createdById: 'admin1',
        updatedById: 'admin1',
      }),
    });
    expect(result).toMatchObject({
      id: 'rule-new',
      payeeType: 'BRAND',
      dealerRateBps: 1000,
      storeRateBps: 500,
      beauticianRateBps: 300,
      brandRateBps: 0,
    });
  });

  it('只填一列时其余三列默认 0', async () => {
    await ctx.service.createRule(ruleInput({ scope: 'DEFAULT', dealerRateBps: 1000 }));
    expect(ctx.prisma.profitSharingRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'BRAND',
        dealerRateBps: 1000,
        storeRateBps: 0,
        beauticianRateBps: 0,
        brandRateBps: 0,
      }),
    });
  });

  it('STORE 规则：门店为收款方得余款，storeRateBps 归一化归零，校验品牌+经销商+美容师 ≤ cap', async () => {
    const result = await ctx.service.createRule(
      ruleInput({
        scope: 'DEFAULT',
        payeeType: 'STORE',
        brandRateBps: 1500,
        dealerRateBps: 2000,
        beauticianRateBps: 500,
        storeRateBps: 4000,
      }),
      'admin1',
    );
    expect(ctx.prisma.profitSharingRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'STORE',
        brandRateBps: 1500,
        dealerRateBps: 2000,
        beauticianRateBps: 500,
        storeRateBps: 0,
      }),
    });
    expect(result).toMatchObject({ payeeType: 'STORE', storeRateBps: 0 });
  });

  it('存量 BRAND 20/10/0/30 规则编辑：忽略并归零品牌列，非余款方合计 30% 合法可保存', async () => {
    ctx.prisma.profitSharingRule.findUnique.mockResolvedValue({
      id: 'r1',
      scope: 'DEFAULT',
      category: null,
      productId: null,
      payeeType: 'BRAND',
      dealerRateBps: 2000,
      storeRateBps: 1000,
      beauticianRateBps: 0,
      brandRateBps: 3000,
      enabled: true,
    });
    await ctx.service.updateRule(
      ruleInput({
        id: 'r1',
        scope: 'DEFAULT',
        payeeType: 'BRAND',
        dealerRateBps: 2000,
        storeRateBps: 1000,
        beauticianRateBps: 0,
        brandRateBps: 3000,
        enabled: true,
      }),
      'admin2',
    );
    expect(ctx.prisma.profitSharingRule.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: expect.objectContaining({
        payeeType: 'BRAND',
        dealerRateBps: 2000,
        storeRateBps: 1000,
        brandRateBps: 0,
      }),
    });
  });

  it('同维度重复规则 → ConflictException', async () => {
    ctx.prisma.profitSharingRule.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(
      ctx.service.createRule(
        ruleInput({
          scope: 'PRODUCT',
          productId: 'p1',
          dealerRateBps: 1000,
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(ctx.prisma.profitSharingRule.create).not.toHaveBeenCalled();
    expect(ctx.prisma.profitSharingRule.findFirst).toHaveBeenCalledWith({
      where: { scope: 'PRODUCT', category: null, productId: 'p1' },
      select: { id: true },
    });
  });

  it('非余款方合计 = cap 放行；收款方列不参与校验', async () => {
    await ctx.service.createRule(
      ruleInput({
        scope: 'DEFAULT',
        payeeType: 'BRAND',
        dealerRateBps: 2000,
        storeRateBps: 2000,
        beauticianRateBps: 1000,
        brandRateBps: 3000, // 收款方列不参与，归零
      }),
    );
    expect(ctx.prisma.profitSharingRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'BRAND',
        dealerRateBps: 2000,
        storeRateBps: 2000,
        beauticianRateBps: 1000,
        brandRateBps: 0,
        scope: 'DEFAULT',
      }),
    });
  });

  it('非余款方合计超 cap（默认 5000）→ ValidationException（清晰文案）', async () => {
    await expect(
      ctx.service.createRule(
        ruleInput({
          scope: 'DEFAULT',
          payeeType: 'BRAND',
          dealerRateBps: 3000,
          storeRateBps: 3000,
          beauticianRateBps: 2000,
        }),
      ),
    ).rejects.toThrow(/品牌收款规则非余款方比例合计 8000 bps.*超过上限 5000 bps/);
    await expect(
      ctx.service.createRule(
        ruleInput({
          scope: 'DEFAULT',
          payeeType: 'STORE',
          brandRateBps: 3000,
          dealerRateBps: 2000,
          beauticianRateBps: 500,
        }),
      ),
    ).rejects.toThrow(/门店收款规则非余款方比例合计 5500 bps.*超过上限 5000 bps/);
    expect(ctx.prisma.profitSharingRule.create).not.toHaveBeenCalled();
  });

  it('单列越界（>5000 / 负数 / 非整数）→ ValidationException', async () => {
    await expect(
      ctx.service.createRule(ruleInput({ scope: 'DEFAULT', dealerRateBps: 6000 })),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      ctx.service.createRule(ruleInput({ scope: 'DEFAULT', beauticianRateBps: -1 })),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      ctx.service.createRule(
        ruleInput({ scope: 'DEFAULT', payeeType: 'STORE', brandRateBps: 5000.5 }),
      ),
    ).rejects.toBeInstanceOf(ValidationException);
    // BRAND 下品牌列是收款方列，非 0/非整数一律忽略并归零，不报错
    await ctx.service.createRule(
      ruleInput({ scope: 'DEFAULT', payeeType: 'BRAND', brandRateBps: 5000.5 }),
    );
  });

  it('单列超过当前 cap（cap=3000 时 3500）→ ValidationException', async () => {
    ctx = createHarness({ PROFIT_SHARING_CAP_BPS: '3000' });
    await expect(
      ctx.service.createRule(ruleInput({ scope: 'DEFAULT', storeRateBps: 3500 })),
    ).rejects.toThrow(/超过上限 3000 bps/);
  });

  it('CATEGORY 缺类目 / PRODUCT 缺商品 → ValidationException', async () => {
    await expect(
      ctx.service.createRule(ruleInput({ scope: 'CATEGORY', dealerRateBps: 100 })),
    ).rejects.toThrow(/必须填写类目/);
    await expect(
      ctx.service.createRule(ruleInput({ scope: 'PRODUCT', dealerRateBps: 100 })),
    ).rejects.toThrow(/必须填写商品/);
  });

  it('生效截止早于起始 → ValidationException', async () => {
    await expect(
      ctx.service.createRule(
        ruleInput({
          scope: 'DEFAULT',
          dealerRateBps: 100,
          effectiveFrom: new Date('2026-12-20T00:00:00Z'),
          effectiveTo: new Date('2026-12-10T00:00:00Z'),
        }),
      ),
    ).rejects.toThrow(/不能早于/);
  });

  it('编辑规则：不存在 → NotFound；存在则排除自身做唯一/合计校验', async () => {
    await expect(
      ctx.service.updateRule(ruleInput({ id: 'missing', scope: 'DEFAULT', dealerRateBps: 100 })),
    ).rejects.toThrow(/not found/i);

    ctx.prisma.profitSharingRule.findUnique.mockResolvedValue({
      id: 'r1',
      scope: 'DEFAULT',
      category: null,
      productId: null,
      dealerRateBps: 1000,
      storeRateBps: 0,
      beauticianRateBps: 0,
      brandRateBps: 0,
      enabled: true,
    });
    await ctx.service.updateRule(
      ruleInput({ id: 'r1', scope: 'DEFAULT', dealerRateBps: 1200, enabled: true }),
      'admin2',
    );
    expect(ctx.prisma.profitSharingRule.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: { not: 'r1' } }),
      select: { id: true },
    });
    expect(ctx.prisma.profitSharingRule.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: expect.objectContaining({ dealerRateBps: 1200, updatedById: 'admin2' }),
    });
  });

  it('启用规则时非余款方合计超 cap 拒绝；停用放行', async () => {
    ctx.prisma.profitSharingRule.findUnique.mockResolvedValue({
      id: 'r1',
      scope: 'DEFAULT',
      category: null,
      productId: null,
      payeeType: 'BRAND',
      dealerRateBps: 3000,
      storeRateBps: 3000,
      beauticianRateBps: 3000,
      brandRateBps: 1001,
      enabled: false,
    });
    ctx.prisma.profitSharingRule.findFirst.mockResolvedValue(null);

    await expect(ctx.service.toggleRule({ id: 'r1', enabled: true })).rejects.toThrow(
      /品牌收款规则非余款方比例合计 9000 bps.*超过上限 5000 bps/,
    );
    expect(ctx.prisma.profitSharingRule.update).not.toHaveBeenCalled();

    await ctx.service.toggleRule({ id: 'r1', enabled: false });
    expect(ctx.prisma.profitSharingRule.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { enabled: false },
    });
  });

  it('listRules 返回规则与当前上限，支持范围/启停筛选（无受益方筛选）', async () => {
    ctx = createHarness({ PROFIT_SHARING_CAP_BPS: '4000' });
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([{ id: 'r1' }]);
    const res = await ctx.service.listRules({ scope: 'STORE' as any, enabled: true });
    expect(res).toEqual({ items: [{ id: 'r1' }], capBps: 4000 });
    expect(ctx.prisma.profitSharingRule.findMany).toHaveBeenCalledWith({
      where: { scope: 'STORE', enabled: true },
      orderBy: [{ scope: 'asc' }, { createdAt: 'desc' }],
    });
  });
});

describe('SettlementService.recordForOrderInTx 记账生成', () => {
  it('普通订单：按一条多级规则落账 + 解析本地外键 + 快照', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([
      {
        id: 'r1',
        scope: 'DEFAULT',
        category: null,
        productId: null,
        dealerRateBps: 1000,
        storeRateBps: 500,
        beauticianRateBps: 0,
        brandRateBps: 0,
        enabled: true,
        effectiveFrom: null,
        effectiveTo: null,
      },
    ]);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');

    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1',
        orderNo: 'WS20261216AAAAAA',
        source: 'MINIAPP',
        payeeType: 'BRAND',
        calcBaseFen: 10000,
        dealerRateBps: 1000,
        dealerAmountFen: 1000,
        storeRateBps: 500,
        storeAmountFen: 500,
        beauticianRateBps: 0,
        beauticianAmountFen: 0,
        beauticianExternalId: null,
        brandAmountFen: 8500,
        dealerExternalId: 201,
        storeExternalId: 101,
        storeId: 'store1',
        dealerId: 'dl1',
        storeMerchantId: 'm1',
        status: 'PENDING',
        ruleSnapshot: expect.objectContaining({
          rule: expect.objectContaining({
            id: 'r1',
            scope: 'DEFAULT',
            dealerRateBps: 1000,
            storeRateBps: 500,
            beauticianRateBps: 0,
            brandRateBps: 0,
          }),
        }),
      }),
    });
  });

  it('美容师归属：传 beauticianExternalId 给引擎，写美容师流水列', async () => {
    const ctx = createHarness();
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ beauticianExternalId: 301 }));
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([
      {
        id: 'r1',
        scope: 'DEFAULT',
        category: null,
        productId: null,
        dealerRateBps: 1000,
        storeRateBps: 500,
        beauticianRateBps: 300,
        brandRateBps: 0,
        enabled: true,
        effectiveFrom: null,
        effectiveTo: null,
      },
    ]);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        dealerAmountFen: 1000,
        storeAmountFen: 500,
        beauticianRateBps: 300,
        beauticianAmountFen: 300,
        beauticianExternalId: 301,
        brandAmountFen: 8200,
      }),
    });
  });

  it('幂等：已有流水直接返回 EXISTS，不重复创建', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findUnique.mockResolvedValue({ id: 'l1', orderId: 'o1' });
    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res).toMatchObject({ recorded: false, reason: 'EXISTS', ledger: { id: 'l1' } });
    expect(ctx.prisma.profitSharingLedger.create).not.toHaveBeenCalled();
    expect(ctx.prisma.order.findUnique).not.toHaveBeenCalled();
  });

  it('超上限：拒绝记账返回 CAP_EXCEEDED，不写流水', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([
      {
        id: 'r1',
        scope: 'DEFAULT',
        category: null,
        productId: null,
        dealerRateBps: 3000,
        storeRateBps: 3000,
        beauticianRateBps: 0,
        brandRateBps: 0,
        enabled: true,
        effectiveFrom: null,
        effectiveTo: null,
      },
    ]);
    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(false);
    expect(res.reason).toBe('CAP_EXCEEDED');
    expect(res.error?.code).toBe('CAP_EXCEEDED');
    expect(ctx.prisma.profitSharingLedger.create).not.toHaveBeenCalled();
  });

  it('到店券单：calcBaseFen = StoreSettlementRecord.amountFen，只结门店，美容师 0', async () => {
    const ctx = createHarness();
    ctx.prisma.order.findUnique.mockResolvedValue(
      orderRow({
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        beauticianExternalId: 301,
        settlementRecord: { amountFen: 5000 },
      }),
    );
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([
      {
        id: 'r1',
        scope: 'DEFAULT',
        category: null,
        productId: null,
        dealerRateBps: 1000,
        storeRateBps: 500,
        beauticianRateBps: 300,
        brandRateBps: 0,
        enabled: true,
        effectiveFrom: null,
        effectiveTo: null,
      },
    ]);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        calcBaseFen: 5000,
        dealerAmountFen: 0,
        dealerRateBps: 0,
        storeAmountFen: 5000,
        storeRateBps: 0,
        beauticianAmountFen: 0,
        beauticianRateBps: 0,
        brandAmountFen: 0,
        ruleSnapshot: expect.objectContaining({ storeCoupon: true, rule: null }),
      }),
    });
  });

  it('无归属订单：仍记品牌全款', async () => {
    const ctx = createHarness();
    ctx.prisma.order.findUnique.mockResolvedValue(
      orderRow({
        attributionStoreId: null,
        storeExternalId: null,
        dealerExternalId: null,
        beauticianExternalId: null,
      }),
    );
    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        calcBaseFen: 10000,
        dealerAmountFen: 0,
        storeAmountFen: 0,
        beauticianAmountFen: 0,
        brandAmountFen: 10000,
        ruleSnapshot: expect.objectContaining({ unattributed: true }),
      }),
    });
  });

  it('本地外键解析失败：留 null 不阻塞记账', async () => {
    const ctx = createHarness();
    ctx.prisma.dealer.findUnique.mockRejectedValue(new Error('dealer lookup failed'));
    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ dealerId: null, dealerMerchantId: null }),
    });
  });

  const rule302050 = [
    {
      id: 'r1',
      scope: 'DEFAULT',
      category: null,
      productId: null,
      dealerRateBps: 2000,
      storeRateBps: 5000,
      beauticianRateBps: 0,
      brandRateBps: 3000,
      enabled: true,
      effectiveFrom: null,
      effectiveTo: null,
    },
  ];

  it('收款方=门店独立主体（快照=门店 Merchant.subMchid 且非直营）：payeeType=STORE，品牌/经销商按列、门店得余款', async () => {
    const ctx = createHarness({ WX_PAY_SUB_MCH_ID: 'BRAND_MCH' });
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ paySubMchid: 'STORE_MCH' }));
    ctx.prisma.merchant.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.storeId) return { id: 'm1', subMchid: 'STORE_MCH', isDirectOperated: false };
      if (where.dealerId) return { id: 'md1' };
      return null;
    });
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue(rule302050);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'STORE',
        calcBaseFen: 10000,
        brandAmountFen: 3000,
        dealerRateBps: 2000,
        dealerAmountFen: 2000,
        storeRateBps: 0,
        storeAmountFen: 5000,
        beauticianAmountFen: 0,
        storeId: 'store1',
        storeMerchantId: 'm1',
        dealerId: 'dl1',
        dealerMerchantId: 'md1',
        ruleSnapshot: expect.objectContaining({
          payeeType: 'STORE',
          rule: expect.objectContaining({ id: 'r1', brandRateBps: 3000 }),
        }),
      }),
    });
  });

  it('快照=品牌商户号（与 WX_PAY_SUB_MCH_ID 相同）：payeeType=BRAND，dealer+store 超 cap 拒绝落账', async () => {
    const ctx = createHarness({ WX_PAY_SUB_MCH_ID: 'BRAND_MCH' });
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ paySubMchid: 'BRAND_MCH' }));
    ctx.prisma.merchant.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.storeId) return { id: 'm1', subMchid: 'BRAND_MCH', isDirectOperated: false };
      if (where.dealerId) return { id: 'md1' };
      return null;
    });
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue(rule302050);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(false);
    expect(res.reason).toBe('CAP_EXCEEDED');
    expect(ctx.prisma.profitSharingLedger.create).not.toHaveBeenCalled();
  });

  it('直营同主体店：payeeType=BRAND，不给 STORE 份额，经销商 20% 照分，品牌得余款', async () => {
    const ctx = createHarness({ WX_PAY_SUB_MCH_ID: 'BRAND_MCH' });
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ paySubMchid: 'BRAND_MCH' }));
    ctx.prisma.merchant.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.storeId) return { id: 'm1', subMchid: 'BRAND_MCH', isDirectOperated: true };
      if (where.dealerId) return { id: 'md1' };
      return null;
    });
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue(rule302050);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'BRAND',
        brandAmountFen: 8000,
        dealerAmountFen: 2000,
        storeAmountFen: 0,
        storeRateBps: 0,
        ruleSnapshot: expect.objectContaining({
          payeeType: 'BRAND',
          rule: expect.objectContaining({ id: 'r1' }),
        }),
      }),
    });
  });

  it('直营同主体店：美容师份额保留', async () => {
    const ctx = createHarness({ WX_PAY_SUB_MCH_ID: 'BRAND_MCH' });
    ctx.prisma.order.findUnique.mockResolvedValue(
      orderRow({ paySubMchid: 'BRAND_MCH', beauticianExternalId: 301 }),
    );
    ctx.prisma.merchant.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.storeId) return { id: 'm1', subMchid: 'BRAND_MCH', isDirectOperated: true };
      if (where.dealerId) return { id: 'md1' };
      return null;
    });
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([
      {
        id: 'r1',
        scope: 'DEFAULT',
        category: null,
        productId: null,
        dealerRateBps: 2000,
        storeRateBps: 5000,
        beauticianRateBps: 1000,
        brandRateBps: 3000,
        enabled: true,
        effectiveFrom: null,
        effectiveTo: null,
      },
    ]);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'BRAND',
        dealerAmountFen: 2000,
        storeAmountFen: 0,
        beauticianRateBps: 1000,
        beauticianAmountFen: 1000,
        beauticianExternalId: 301,
        brandAmountFen: 7000,
      }),
    });
  });

  it('无归属订单（即使快照有值）：payeeType=BRAND，品牌全款', async () => {
    const ctx = createHarness({ WX_PAY_SUB_MCH_ID: 'BRAND_MCH' });
    ctx.prisma.order.findUnique.mockResolvedValue(
      orderRow({
        paySubMchid: 'STORE_MCH',
        attributionStoreId: null,
        storeExternalId: null,
        dealerExternalId: null,
        beauticianExternalId: null,
      }),
    );
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue(rule302050);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'BRAND',
        brandAmountFen: 10000,
        dealerAmountFen: 0,
        storeAmountFen: 0,
        beauticianAmountFen: 0,
      }),
    });
  });
});

describe('SettlementService.recordForOrderSafe 分账通知', () => {
  it('recorded=true 且非 backfill → 触发一次通知', async () => {
    const notify = { notifyLedgerRecorded: vi.fn(async () => undefined) };
    const ctx = createHarness({}, notify);
    const ledgerRow = { id: 'l1', orderNo: 'WS1', dealerAmountFen: 100 };
    vi.spyOn(ctx.service, 'recordForOrderInTx').mockResolvedValue({
      recorded: true,
      ledger: ledgerRow,
    });

    const res = await ctx.service.recordForOrderSafe('o1', 'confirm-receipt');

    expect(res).toMatchObject({ recorded: true });
    expect(notify.notifyLedgerRecorded).toHaveBeenCalledTimes(1);
    expect(notify.notifyLedgerRecorded).toHaveBeenCalledWith(ledgerRow);
  });

  it('EXISTS / CAP_EXCEEDED → 不触发通知', async () => {
    const notify = { notifyLedgerRecorded: vi.fn(async () => undefined) };
    const ctx = createHarness({}, notify);
    const spy = vi.spyOn(ctx.service, 'recordForOrderInTx');
    spy.mockResolvedValueOnce({
      recorded: false,
      reason: 'EXISTS',
      ledger: { id: 'l1', orderNo: 'WS1' },
    });
    spy.mockResolvedValueOnce({
      recorded: false,
      reason: 'CAP_EXCEEDED',
      error: { code: 'CAP_EXCEEDED', message: '超上限' },
    });

    await ctx.service.recordForOrderSafe('o1');
    await ctx.service.recordForOrderSafe('o2');

    expect(notify.notifyLedgerRecorded).not.toHaveBeenCalled();
  });

  it("context='backfill' → 即使新建流水也不通知", async () => {
    const notify = { notifyLedgerRecorded: vi.fn(async () => undefined) };
    const ctx = createHarness({}, notify);
    vi.spyOn(ctx.service, 'recordForOrderInTx').mockResolvedValue({
      recorded: true,
      ledger: { id: 'l1', orderNo: 'WS1' },
    });

    const res = await ctx.service.recordForOrderSafe('o1', 'backfill');

    expect(res).toMatchObject({ recorded: true });
    expect(notify.notifyLedgerRecorded).not.toHaveBeenCalled();
  });

  it('通知抛异常不影响记账结果', async () => {
    const notify = {
      notifyLedgerRecorded: vi.fn(async () => {
        throw new Error('notify boom');
      }),
    };
    const ctx = createHarness({}, notify);
    vi.spyOn(ctx.service, 'recordForOrderInTx').mockResolvedValue({
      recorded: true,
      ledger: { id: 'l1', orderNo: 'WS1' },
    });

    const res = await ctx.service.recordForOrderSafe('o1');

    expect(res).toMatchObject({ recorded: true, ledger: { id: 'l1' } });
  });
});

describe('SettlementService 退款作废', () => {
  it('PENDING → VOID', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findUnique.mockResolvedValue({
      id: 'l1',
      orderId: 'o1',
      orderNo: 'WS20261216AAAAAA',
      status: 'PENDING',
    });
    const res = await ctx.service.voidForOrderFullRefundInTx(ctx.prisma, 'o1');
    expect(res).toBe('VOID');
    expect(ctx.prisma.profitSharingLedger.update).toHaveBeenCalledWith({
      where: { orderId: 'o1' },
      data: expect.objectContaining({ status: 'VOID' }),
    });
  });

  it('SETTLED_OFFLINE 不自动冲销', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findUnique.mockResolvedValue({
      id: 'l1',
      orderId: 'o1',
      orderNo: 'WS20261216AAAAAA',
      status: 'SETTLED_OFFLINE',
    });
    const res = await ctx.service.voidForOrderFullRefundInTx(ctx.prisma, 'o1');
    expect(res).toBe('SETTLED_OFFLINE');
    expect(ctx.prisma.profitSharingLedger.update).not.toHaveBeenCalled();
  });

  it('无流水 → NONE', async () => {
    const ctx = createHarness();
    const res = await ctx.service.voidForOrderFullRefundInTx(ctx.prisma, 'o1');
    expect(res).toBe('NONE');
  });
});

describe('SettlementService 对账单', () => {
  function ledgerRow(overrides: Record<string, any> = {}) {
    return {
      id: 'l1',
      orderId: 'o1',
      orderNo: 'WS1',
      source: 'MINIAPP',
      calcBaseFen: 10000,
      dealerRateBps: 1000,
      dealerAmountFen: 1000,
      storeRateBps: 500,
      storeAmountFen: 500,
      beauticianRateBps: 0,
      beauticianAmountFen: 0,
      beauticianExternalId: null,
      brandAmountFen: 8500,
      dealerExternalId: 201,
      storeExternalId: 101,
      storeId: 'store1',
      status: 'PENDING',
      recordedAt: new Date('2026-12-10T00:00:00Z'),
      ...overrides,
    };
  }

  it('generateStatements：按受益方聚合非 VOID 流水并 upsert（到店券经销商 0 不入经销商对账单）', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findMany.mockResolvedValue([
      ledgerRow(),
      ledgerRow({
        id: 'l2',
        orderId: 'o2',
        calcBaseFen: 5000,
        dealerAmountFen: 500,
        storeAmountFen: 250,
      }),
      ledgerRow({
        id: 'l3',
        orderId: 'o3',
        source: 'STORE_COUPON',
        calcBaseFen: 5000,
        dealerRateBps: 0,
        dealerAmountFen: 0,
        storeRateBps: 0,
        storeAmountFen: 5000,
        brandAmountFen: 0,
      }),
    ]);
    ctx.prisma.dealer.findMany.mockResolvedValue([{ externalId: 201, name: '华东经销商' }]);
    ctx.prisma.store.findMany.mockResolvedValue([
      { id: 'store1', externalId: 101, name: '滨江店' },
    ]);

    const periodStart = new Date('2026-12-01T00:00:00Z');
    const periodEnd = new Date('2027-01-01T00:00:00Z');
    const res = await ctx.service.generateStatements({ periodStart, periodEnd });

    expect(res.generated).toBe(2);
    const upsertCalls = ctx.prisma.settlementStatement.upsert.mock.calls.map((c: any) => c[0]);
    const dealerCall = upsertCalls.find(
      (c: any) =>
        c.where.beneficiaryType_beneficiaryKey_periodStart_periodEnd.beneficiaryType === 'DEALER',
    );
    expect(dealerCall).toMatchObject({
      where: {
        beneficiaryType_beneficiaryKey_periodStart_periodEnd: {
          beneficiaryType: 'DEALER',
          beneficiaryKey: '201',
          periodStart,
          periodEnd,
        },
      },
      create: {
        beneficiaryKey: '201',
        beneficiaryName: '华东经销商',
        orderCount: 2,
        totalBaseFen: 15000,
        totalAmountFen: 1500,
        status: 'PENDING',
      },
    });
    const storeCall = upsertCalls.find(
      (c: any) =>
        c.where.beneficiaryType_beneficiaryKey_periodStart_periodEnd.beneficiaryType === 'STORE',
    );
    expect(storeCall).toMatchObject({
      create: {
        beneficiaryKey: 'store1',
        beneficiaryName: '滨江店',
        orderCount: 3,
        totalBaseFen: 20000,
        totalAmountFen: 5750,
      },
    });
  });

  it('generateStatements：美容师按 beauticianExternalId 聚合，名字优先 StoreStaff.name', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findMany.mockResolvedValue([
      ledgerRow({
        id: 'l1',
        beauticianRateBps: 300,
        beauticianAmountFen: 300,
        beauticianExternalId: 301,
      }),
      ledgerRow({
        id: 'l2',
        orderId: 'o2',
        beauticianRateBps: 300,
        beauticianAmountFen: 450,
        beauticianExternalId: 301,
      }),
    ]);
    ctx.prisma.storeStaff.findMany.mockResolvedValue([{ externalId: 301, name: '美容师小美' }]);

    const res = await ctx.service.generateStatements({
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date('2027-01-01T00:00:00Z'),
    });
    expect(res.generated).toBe(3);
    const upsertCalls = ctx.prisma.settlementStatement.upsert.mock.calls.map((c: any) => c[0]);
    const beauticianCall = upsertCalls.find(
      (c: any) =>
        c.where.beneficiaryType_beneficiaryKey_periodStart_periodEnd.beneficiaryType ===
        'BEAUTICIAN',
    );
    expect(beauticianCall).toMatchObject({
      where: {
        beneficiaryType_beneficiaryKey_periodStart_periodEnd: {
          beneficiaryType: 'BEAUTICIAN',
          beneficiaryKey: '301',
        },
      },
      create: {
        beneficiaryKey: '301',
        beneficiaryName: '美容师小美',
        orderCount: 2,
        totalBaseFen: 20000,
        totalAmountFen: 750,
        status: 'PENDING',
      },
    });
  });

  it('getStatementDetail：BEAUTICIAN 对账单按 beauticianExternalId 展开流水', async () => {
    const ctx = createHarness();
    ctx.prisma.settlementStatement.findUnique.mockResolvedValue({
      id: 'stmt1',
      beneficiaryType: 'BEAUTICIAN',
      beneficiaryKey: '301',
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date('2027-01-01T00:00:00Z'),
    });
    const res = await ctx.service.getStatementDetail('stmt1');
    expect(res.items).toHaveLength(0);
    const where = ctx.prisma.profitSharingLedger.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      beauticianExternalId: 301,
      beauticianAmountFen: { gt: 0 },
      status: { not: 'VOID' },
    });
  });

  it('generateStatements：只查周期内非 VOID 流水', async () => {
    const ctx = createHarness();
    const periodStart = new Date('2026-12-01T00:00:00Z');
    const periodEnd = new Date('2027-01-01T00:00:00Z');
    await ctx.service.generateStatements({ periodStart, periodEnd });
    expect(ctx.prisma.profitSharingLedger.findMany).toHaveBeenCalledWith({
      where: { recordedAt: { gte: periodStart, lt: periodEnd }, status: { not: 'VOID' } },
    });
  });

  it('getStatementDetail：展开周期内该受益方非 VOID 流水', async () => {
    const ctx = createHarness();
    ctx.prisma.settlementStatement.findUnique.mockResolvedValue({
      id: 'stmt1',
      beneficiaryType: 'STORE',
      beneficiaryKey: 'store1',
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date('2027-01-01T00:00:00Z'),
    });
    ctx.prisma.profitSharingLedger.findMany.mockResolvedValue([ledgerRow()]);

    const res = await ctx.service.getStatementDetail('stmt1');
    expect(res.items).toHaveLength(1);
    const where = ctx.prisma.profitSharingLedger.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      storeAmountFen: { gt: 0 },
      status: { not: 'VOID' },
      recordedAt: {
        gte: new Date('2026-12-01T00:00:00Z'),
        lt: new Date('2027-01-01T00:00:00Z'),
      },
    });
    expect(where.OR).toContainEqual({ storeId: 'store1' });
  });

  it('settleStatementOffline：周期内该受益方 PENDING 流水批量置 SETTLED_OFFLINE + 对账单同步', async () => {
    const ctx = createHarness();
    ctx.prisma.settlementStatement.findUnique.mockResolvedValue({
      id: 'stmt1',
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date('2027-01-01T00:00:00Z'),
      status: 'PENDING',
    });
    ctx.prisma.profitSharingLedger.updateMany.mockResolvedValue({ count: 2 });
    ctx.prisma.settlementStatement.update.mockResolvedValue({
      id: 'stmt1',
      status: 'SETTLED_OFFLINE',
    });

    const res = await ctx.service.settleStatementOffline(
      { statementId: 'stmt1', settleNote: '12 月线下打款' },
      'admin1',
    );

    expect(res.settledCount).toBe(2);
    expect(ctx.prisma.profitSharingLedger.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        dealerExternalId: 201,
        dealerAmountFen: { gt: 0 },
        status: 'PENDING',
        recordedAt: {
          gte: new Date('2026-12-01T00:00:00Z'),
          lt: new Date('2027-01-01T00:00:00Z'),
        },
      }),
      data: expect.objectContaining({
        status: 'SETTLED_OFFLINE',
        settledAt: expect.any(Date),
        settledBy: 'admin1',
        settleNote: '12 月线下打款',
      }),
    });
    expect(ctx.prisma.settlementStatement.update).toHaveBeenCalledWith({
      where: { id: 'stmt1' },
      data: expect.objectContaining({
        status: 'SETTLED_OFFLINE',
        settledBy: 'admin1',
        settleNote: '12 月线下打款',
      }),
    });
  });
});

describe('SettlementService 流水查询/汇总/补记', () => {
  it('listLedgers：筛选条件 + 汇总（排除 VOID，pendingCount）', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findMany.mockResolvedValue([{ id: 'l1' }]);
    ctx.prisma.profitSharingLedger.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    ctx.prisma.profitSharingLedger.aggregate.mockResolvedValue({
      _sum: {
        calcBaseFen: 10000,
        dealerAmountFen: 1000,
        storeAmountFen: 500,
        beauticianAmountFen: 0,
        brandAmountFen: 8500,
      },
    });

    const res = await ctx.service.listLedgers({
      status: 'PENDING',
      dealerExternalId: 201,
      source: 'MINIAPP',
      recordedFrom: new Date('2026-12-01T00:00:00Z'),
      recordedTo: new Date('2026-12-31T23:59:59Z'),
    });

    expect(res.items).toEqual([
      {
        id: 'l1',
        feeRateBps: 0,
        feeAmountFen: 0,
        distributableBaseFen: 0,
        dealerSettleState: 'PENDING',
        storeSettleState: 'PENDING',
        beauticianSettleState: 'PENDING',
        dealerBatchNo: null,
        storeBatchNo: null,
        beauticianBatchNo: null,
      },
    ]);
    expect(res.sums).toEqual({
      totalCalcBaseFen: 10000,
      totalDealerAmountFen: 1000,
      totalStoreAmountFen: 500,
      totalBeauticianAmountFen: 0,
      totalBrandAmountFen: 8500,
      pendingCount: 1,
    });
    expect(ctx.prisma.profitSharingLedger.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'PENDING',
          dealerExternalId: 201,
          source: 'MINIAPP',
        }),
      }),
    );
  });

  it('exportLedgers / exportStatements 返回导出行数据', async () => {
    const ctx = createHarness();
    const recordedAt = new Date('2026-12-10T00:00:00Z');
    ctx.prisma.profitSharingLedger.findMany.mockResolvedValue([
      {
        orderNo: 'WS1',
        recordedAt,
        source: 'MINIAPP',
        calcBaseFen: 100,
        dealerRateBps: 0,
        dealerAmountFen: 0,
        storeRateBps: 0,
        storeAmountFen: 0,
        beauticianRateBps: 0,
        beauticianAmountFen: 0,
        beauticianExternalId: null,
        brandAmountFen: 100,
        dealerExternalId: null,
        storeExternalId: null,
        storeId: null,
        status: 'PENDING',
        settledAt: null,
        settledBy: null,
        settleNote: null,
      },
    ]);
    const ledgerExport = await ctx.service.exportLedgers({});
    expect(ledgerExport.rows).toEqual([
      expect.objectContaining({ orderNo: 'WS1', calcBaseFen: 100, brandAmountFen: 100 }),
    ]);

    ctx.prisma.settlementStatement.findMany.mockResolvedValue([
      {
        beneficiaryType: 'DEALER',
        beneficiaryKey: '201',
        beneficiaryName: '华东经销商',
        periodStart: new Date('2026-12-01T00:00:00Z'),
        periodEnd: new Date('2027-01-01T00:00:00Z'),
        orderCount: 1,
        totalBaseFen: 100,
        totalAmountFen: 10,
        status: 'PENDING',
        settledAt: null,
        settledBy: null,
        settleNote: null,
      },
    ]);
    const statementExport = await ctx.service.exportStatements({});
    expect(statementExport.rows).toEqual([
      expect.objectContaining({ beneficiaryKey: '201', totalAmountFen: 10 }),
    ]);
  });

  it('exportLedgers：导出行带经销商/门店/美容师名称', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findMany.mockResolvedValue([
      {
        orderNo: 'WS1',
        recordedAt: new Date('2026-12-10T00:00:00Z'),
        source: 'MINIAPP',
        calcBaseFen: 100,
        dealerRateBps: 1000,
        dealerAmountFen: 10,
        storeRateBps: 500,
        storeAmountFen: 5,
        beauticianRateBps: 300,
        beauticianAmountFen: 3,
        brandAmountFen: 82,
        dealerExternalId: 201,
        storeExternalId: 101,
        beauticianExternalId: 301,
        storeId: null,
        dealerId: null,
        status: 'PENDING',
        settledAt: null,
        settledBy: null,
        settleNote: null,
      },
    ]);
    ctx.prisma.dealer.findMany.mockResolvedValue([
      { id: 'dl1', externalId: 201, name: '华东经销商' },
    ]);
    ctx.prisma.store.findMany.mockResolvedValue([
      { id: 'store1', externalId: 101, name: '滨江店' },
    ]);
    ctx.prisma.storeStaff.findMany.mockResolvedValue([{ externalId: 301, name: '美容师小美' }]);

    const res = await ctx.service.exportLedgers({});

    expect(res.rows).toEqual([
      expect.objectContaining({
        orderNo: 'WS1',
        dealerExternalId: 201,
        dealerName: '华东经销商',
        storeExternalId: 101,
        storeName: '滨江店',
        beauticianExternalId: 301,
        beauticianName: '美容师小美',
      }),
    ]);
  });

  it('getLedger：详情返回受益方名称（外部 ID 关联 + 缺失回落 null）', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findUnique.mockResolvedValue({
      id: 'l1',
      orderId: 'o1',
      orderNo: 'WS1',
      source: 'MINIAPP',
      payeeType: 'BRAND',
      status: 'PENDING',
      dealerId: null,
      dealerExternalId: 201,
      storeId: 'store1',
      storeExternalId: 101,
      beauticianExternalId: 301,
    });
    ctx.prisma.dealer.findMany.mockResolvedValue([
      { id: 'dl1', externalId: 201, name: '华东经销商' },
    ]);
    ctx.prisma.store.findMany.mockResolvedValue([
      { id: 'store1', externalId: 101, name: '滨江店' },
    ]);
    ctx.prisma.storeStaff.findMany.mockResolvedValue([{ externalId: 301, name: '美容师小美' }]);

    const res = await ctx.service.getLedger('l1');

    expect(res).toMatchObject({
      id: 'l1',
      dealerExternalId: 201,
      dealerName: '华东经销商',
      storeId: 'store1',
      storeName: '滨江店',
      beauticianExternalId: 301,
      beauticianName: '美容师小美',
      dealerSettleState: 'PENDING',
    });
    expect(ctx.prisma.dealer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { OR: [{ externalId: { in: [201] } }] } }),
    );
  });

  it('getLedger：名称查不到时回落 null（保留 ID 不清空）', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingLedger.findUnique.mockResolvedValue({
      id: 'l1',
      orderId: 'o1',
      orderNo: 'WS1',
      source: 'MINIAPP',
      payeeType: 'BRAND',
      status: 'PENDING',
      dealerId: null,
      dealerExternalId: 999,
      storeId: null,
      storeExternalId: 888,
      beauticianExternalId: 777,
    });

    const res = await ctx.service.getLedger('l1');

    expect(res).toMatchObject({
      dealerExternalId: 999,
      storeExternalId: 888,
      beauticianExternalId: 777,
      dealerName: null,
      storeName: null,
      beauticianName: null,
    });
  });

  it('getLedger：流水不存在抛 NotFound', async () => {
    const ctx = createHarness();
    await expect(ctx.service.getLedger('missing')).rejects.toThrow();
  });

  it('backfillCompletedOrders：只扫带归属快照 COMPLETED 单，幂等跳过已有流水', async () => {
    const ctx = createHarness();
    ctx.prisma.order.findMany.mockResolvedValue([{ id: 'o1' }, { id: 'o2' }, { id: 'o3' }]);
    ctx.prisma.profitSharingLedger.findMany.mockResolvedValue([{ orderId: 'o1' }]);
    const spy = vi
      .spyOn(ctx.service, 'recordForOrderSafe')
      .mockResolvedValueOnce({ recorded: true, ledger: { id: 'l2' } })
      .mockResolvedValueOnce({ recorded: false, reason: 'CAP_EXCEEDED' });

    const res = await ctx.service.backfillCompletedOrders();

    expect(ctx.prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'COMPLETED',
          OR: [
            { attributionStoreId: { not: null } },
            { storeExternalId: { not: null } },
            { dealerExternalId: { not: null } },
            { beauticianExternalId: { not: null } },
          ],
        },
      }),
    );
    expect(spy).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ scanned: 3, recorded: 1, skipped: 1, failed: 1, capBlocked: 1 });
  });
});

describe('SettlementService 规则声明/实际收款主体差异', () => {
  const baseRule = {
    id: 'r-store',
    scope: 'DEFAULT',
    category: null,
    productId: null,
    payeeType: 'STORE',
    brandRateBps: 1000,
    dealerRateBps: 2000,
    beauticianRateBps: 0,
    storeRateBps: 3000,
    enabled: true,
    effectiveFrom: null,
    effectiveTo: null,
  };

  it('规则声明 STORE 且实际支付回落 BRAND（无支付快照）：按 BRAND 口径，storeRateBps 归 0，快照留差异', async () => {
    const ctx = createHarness({ WX_PAY_SUB_MCH_ID: 'BRAND_MCH' });
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ paySubMchid: null }));
    ctx.prisma.merchant.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.storeId) return { id: 'm1', subMchid: 'STORE_MCH', isDirectOperated: false };
      if (where.dealerId) return { id: 'md1' };
      return null;
    });
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([baseRule]);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'BRAND',
        dealerAmountFen: 2000,
        storeRateBps: 0,
        storeAmountFen: 0,
        brandAmountFen: 8000,
        ruleSnapshot: expect.objectContaining({
          payeeType: 'BRAND',
          declaredPayeeType: 'STORE',
          rule: expect.objectContaining({ id: 'r-store', payeeType: 'STORE' }),
        }),
      }),
    });
  });

  it('规则声明 STORE 且实际 STORE（支付快照=门店 Merchant.subMchid）：门店得余款，快照两者一致', async () => {
    const ctx = createHarness({ WX_PAY_SUB_MCH_ID: 'BRAND_MCH' });
    ctx.prisma.order.findUnique.mockResolvedValue(orderRow({ paySubMchid: 'STORE_MCH' }));
    ctx.prisma.merchant.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.storeId) return { id: 'm1', subMchid: 'STORE_MCH', isDirectOperated: false };
      if (where.dealerId) return { id: 'md1' };
      return null;
    });
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([baseRule]);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payeeType: 'STORE',
        brandAmountFen: 1000,
        dealerAmountFen: 2000,
        storeRateBps: 0,
        storeAmountFen: 7000,
        ruleSnapshot: expect.objectContaining({
          payeeType: 'STORE',
          declaredPayeeType: 'STORE',
        }),
      }),
    });
  });
});

describe('SettlementService 分类规则改绑 categoryId', () => {
  let ctx: ReturnType<typeof createHarness>;
  beforeEach(() => {
    ctx = createHarness();
    (ctx.prisma as any).productCategory = {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'pc_new', name: data.name })),
    };
  });

  it('createRule 传 categoryId：校验分类存在，写入 categoryId 并同步冗余文本', async () => {
    ctx.prisma.productCategory.findFirst.mockResolvedValue({ id: 'pc_1', name: '精华' });
    ctx.prisma.profitSharingRule.findFirst.mockResolvedValue(null);
    await ctx.service.createRule(
      ruleInput({ scope: 'CATEGORY', categoryId: 'pc_1', dealerRateBps: 100 }),
    );
    expect(ctx.prisma.productCategory.findFirst).toHaveBeenCalledWith({
      where: { id: 'pc_1', deletedAt: null },
      select: { id: true, name: true },
    });
    expect(ctx.prisma.profitSharingRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ scope: 'CATEGORY', categoryId: 'pc_1', category: '精华' }),
    });
    // 维度唯一按 categoryId
    expect(ctx.prisma.profitSharingRule.findFirst).toHaveBeenCalledWith({
      where: { scope: 'CATEGORY', categoryId: 'pc_1', productId: null },
      select: { id: true },
    });
  });

  it('createRule 传不存在的 categoryId → ValidationException', async () => {
    await expect(
      ctx.service.createRule(
        ruleInput({ scope: 'CATEGORY', categoryId: 'missing', dealerRateBps: 100 }),
      ),
    ).rejects.toBeInstanceOf(ValidationException);
    expect(ctx.prisma.profitSharingRule.create).not.toHaveBeenCalled();
  });

  it('createRule 只传旧 category 文本：同名分类已存在则绑定，不存在则自动建分类后绑定', async () => {
    ctx.prisma.productCategory.findFirst.mockResolvedValueOnce({ id: 'pc_exist', name: '面霜' });
    await ctx.service.createRule(
      ruleInput({ scope: 'CATEGORY', category: ' 面霜 ', dealerRateBps: 100 }),
    );
    expect(ctx.prisma.profitSharingRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ categoryId: 'pc_exist', category: '面霜' }),
    });

    ctx = createHarness();
    (ctx.prisma as any).productCategory = {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'pc_created', name: data.name })),
    };
    await ctx.service.createRule(
      ruleInput({ scope: 'CATEGORY', category: '新类目', dealerRateBps: 100 }),
    );
    expect(ctx.prisma.productCategory.create).toHaveBeenCalledWith({
      data: { name: '新类目', status: 'ACTIVE' },
      select: { id: true, name: true },
    });
    expect(ctx.prisma.profitSharingRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ categoryId: 'pc_created', category: '新类目' }),
    });
  });

  it('updateRule 传 categoryId：同步冗余文本并排除自身按 categoryId 查重', async () => {
    ctx.prisma.profitSharingRule.findUnique.mockResolvedValue({
      id: 'r1',
      scope: 'CATEGORY',
      categoryId: 'pc_old',
      category: '旧类目',
      productId: null,
      dealerRateBps: 100,
      storeRateBps: 0,
      beauticianRateBps: 0,
      brandRateBps: 0,
      enabled: true,
    });
    ctx.prisma.productCategory.findFirst.mockResolvedValue({ id: 'pc_new', name: '新类目' });
    await ctx.service.updateRule(
      ruleInput({ id: 'r1', scope: 'CATEGORY', categoryId: 'pc_new', dealerRateBps: 100 }),
      'admin2',
    );
    expect(ctx.prisma.profitSharingRule.findFirst).toHaveBeenCalledWith({
      where: { scope: 'CATEGORY', categoryId: 'pc_new', productId: null, id: { not: 'r1' } },
      select: { id: true },
    });
    expect(ctx.prisma.profitSharingRule.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: expect.objectContaining({
        categoryId: 'pc_new',
        category: '新类目',
        updatedById: 'admin2',
      }),
    });
  });

  it('recordForOrderInTx：商品带 categoryId 时按 id 命中分类规则，快照含 categoryId/categoryName', async () => {
    const ctx2 = createHarness();
    ctx2.prisma.order.findUnique.mockResolvedValue(
      orderRow({ product: { id: 'p1', category: '精华', categoryId: 'pc_1' } }),
    );
    ctx2.prisma.profitSharingRule.findMany.mockResolvedValue([
      {
        id: 'cat-rule',
        scope: 'CATEGORY',
        categoryId: 'pc_1',
        category: '精华',
        productId: null,
        dealerRateBps: 1000,
        storeRateBps: 0,
        beauticianRateBps: 0,
        brandRateBps: 0,
        enabled: true,
        effectiveFrom: null,
        effectiveTo: null,
      },
    ]);
    ctx2.prisma.profitSharingRule.findFirst.mockResolvedValue(null);
    await ctx2.service.recordForOrderInTx(ctx2.prisma, 'o1');
    expect(ctx2.prisma.order.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          product: { select: { id: true, category: true, categoryId: true } },
        }),
      }),
    );
    expect(ctx2.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ruleSnapshot: expect.objectContaining({
          rule: expect.objectContaining({
            id: 'cat-rule',
            scope: 'CATEGORY',
            categoryId: 'pc_1',
            categoryName: '精华',
            category: '精华',
          }),
        }),
      }),
    });
  });
});

describe('SettlementService 门店收款规则按分账模式校验', () => {
  it('普通服务商分账（brandSharingEnabled=false）：保存 STORE 规则被拒绝并提示需开启连锁品牌分账', async () => {
    const { service, prisma } = createHarness({ WX_PAY_BRAND_SHARING_ENABLED: 'false' });
    await expect(
      service.createRule(
        ruleInput({ scope: 'DEFAULT', payeeType: 'STORE', brandRateBps: 1000 }),
        'admin1',
      ),
    ).rejects.toThrow(/需开启连锁品牌分账/);
    expect(prisma.profitSharingRule.create).not.toHaveBeenCalled();
  });

  it('普通服务商分账：BRAND 规则正常保存', async () => {
    const { service } = createHarness({ WX_PAY_BRAND_SHARING_ENABLED: 'false' });
    const result = await service.createRule(
      ruleInput({ scope: 'DEFAULT', payeeType: 'BRAND', dealerRateBps: 1000 }),
      'admin1',
    );
    expect(result).toMatchObject({ payeeType: 'BRAND', dealerRateBps: 1000 });
  });
});

describe('SettlementService.recordForOrderInTx 分账手续费', () => {
  it('读取 PROFIT_SHARING_FEE_BPS=60：扣手续费后按可分配基数算账并快照费率', async () => {
    const ctx = createHarness({ PROFIT_SHARING_FEE_BPS: '60' });
    ctx.prisma.profitSharingRule.findMany.mockResolvedValue([
      {
        id: 'r1',
        scope: 'DEFAULT',
        category: null,
        productId: null,
        dealerRateBps: 1000,
        storeRateBps: 500,
        beauticianRateBps: 0,
        brandRateBps: 0,
        enabled: true,
        effectiveFrom: null,
        effectiveTo: null,
      },
    ]);

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        calcBaseFen: 10000,
        feeRateBps: 60,
        feeAmountFen: 60,
        dealerAmountFen: 994,
        storeAmountFen: 497,
        beauticianAmountFen: 0,
        brandAmountFen: 8449,
        ruleSnapshot: expect.objectContaining({
          feeRateBps: 60,
          feeAmountFen: 60,
          distributableBaseFen: 9940,
        }),
      }),
    });
  });

  it('到店券单同样扣手续费：手续费基于结算金额，门店应结 = 结算金额 - 手续费', async () => {
    const ctx = createHarness({ PROFIT_SHARING_FEE_BPS: '60' });
    ctx.prisma.order.findUnique.mockResolvedValue(
      orderRow({
        source: 'STORE_COUPON',
        totalAmountFen: 0,
        settlementRecord: { amountFen: 5000 },
      }),
    );

    const res = await ctx.service.recordForOrderInTx(ctx.prisma, 'o1');
    expect(res.recorded).toBe(true);
    expect(ctx.prisma.profitSharingLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        calcBaseFen: 5000,
        feeRateBps: 60,
        feeAmountFen: 30,
        storeAmountFen: 4970,
        brandAmountFen: 0,
        ruleSnapshot: expect.objectContaining({
          storeCoupon: true,
          feeRateBps: 60,
          feeAmountFen: 30,
          distributableBaseFen: 4970,
        }),
      }),
    });
  });
});
