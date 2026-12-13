import { describe, expect, it, vi, beforeEach } from 'vitest';
import { StaffStoreHealthService, yesterdayStrUtc8 } from './staff-store-health.service';
import { ForbiddenBusinessException } from '../../../core/exceptions';
import { StaffHealthResponseSchema, type StaffHealthResponse } from '@meiliclub/shared';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 门店健康度聚合服务单测（合成/分档口径本体在 shared store-health.spec.ts）：
 * - snapshotForDate：商城域批量取数 → 归因营收（真实 computeAttributedStoreRevenue 跑 mock prisma）
 *   + mono 域（mock client）→ 五维合成 → (storeExternalId,date) 精确键幂等 upsert
 * - mono null 容错（整批失败 → mono 指标记 missing，快照照常出分）
 * - listForStaff：HQ/DEALER/STORE 范围过滤 + 越权 403 + date 默认昨日（UTC+8）
 */

const DATE = '2026-12-09';

const STORES = [
  {
    id: 'store-1',
    name: '门店A',
    externalId: 88,
    createdAt: new Date('2026-01-10T00:00:00+08:00'), // 店龄 ~11 月 → 成熟店档
    dealer: { externalId: 8 },
  },
  {
    id: 'store-2',
    name: '门店B',
    externalId: 89,
    createdAt: new Date('2026-11-10T00:00:00+08:00'), // 店龄 <1 月 → 新店宽基线
    dealer: null,
  },
];

/** computeAttributedStoreRevenue 输入：s1 直归两单；s2 经 u2 的 ACTIVE 绑定归因 */
const ORDER_ROWS = [
  { storeId: 'store-1', userId: null, totalAmountFen: 100000 },
  { storeId: 'store-1', userId: 'u1', totalAmountFen: 20000 },
  { storeId: null, userId: 'u2', totalAmountFen: 50000 },
];
const BINDINGS = [{ userId: 'u2', storeId: 'store-2' }];

const STAFF_ROWS = [
  { storeId: 'store-1', externalId: 301 },
  { storeId: 'store-1', externalId: 302 },
  { storeId: 'store-2', externalId: 303 },
];
const ACTIVE_ACCOUNTS = [{ identities: [{ type: 'expert', extId: 301 }] }]; // 只有 301 活跃

const MONO_DAY_RESPONSE = {
  items: [
    {
      dealerExternalId: '88',
      metrics: {
        performanceAmountFen: null, // mono 无金额数据源，恒 null（mono worker 实况 2026-12-10）
        stockCouponRedeemedCount: 1,
        soldCount: 5,
        soldAmountFen: null,
        pointsBalanceTotal: 900,
        scanCount: 4,
      },
    },
    // 门店B（89）条目缺失 → 该店 mono 域全 missing
  ],
  meta: { missingMetrics: ['performanceAmountFen', 'soldAmountFen'] },
};

function makePrisma() {
  return {
    store: {
      findMany: vi.fn().mockResolvedValue(STORES),
      findUnique: vi.fn().mockResolvedValue({ externalId: 88, deletedAt: null }),
    },
    order: {
      findMany: vi.fn().mockResolvedValue(ORDER_ROWS),
      groupBy: vi.fn().mockImplementation(
        (args: { by: string[] }) =>
          args.by.includes('contactId')
            ? [{ storeId: 'store-1', contactId: 'c1', _count: { _all: 2 } }]
            : [], // userId 维空
      ),
    },
    channelBinding: {
      findMany: vi.fn().mockResolvedValue(BINDINGS),
      groupBy: vi.fn().mockImplementation(
        (args: { where: { createdAt?: unknown } }) =>
          args.where.createdAt
            ? [{ storeId: 'store-1', _count: { _all: 2 } }] // 当日新增 ACTIVE
            : [
                { storeId: 'store-1', _count: { _all: 20 } },
                { storeId: 'store-2', _count: { _all: 3 } },
              ], // 存量
      ),
    },
    coupon: {
      groupBy: vi
        .fn()
        .mockImplementation((args: { where: { status?: string; createdAt?: unknown } }) => {
          if (args.where.status === 'REDEEMED')
            return [{ claimedStoreId: 'store-1', _count: { _all: 2 } }];
          if (args.where.status === 'ISSUED')
            return [{ claimedStoreId: 'store-1', _count: { _all: 2 } }]; // 期初待核销
          return [{ claimedStoreId: 'store-1', _count: { _all: 5 } }]; // 当日领取
        }),
    },
    copilotTask: {
      groupBy: vi
        .fn()
        .mockImplementation((args: { where: { status: string } }) =>
          args.where.status === 'DONE'
            ? [{ storeId: 'store-1', _count: { _all: 3 } }]
            : [{ storeId: 'store-1', _count: { _all: 1 } }],
        ),
    },
    storeStaff: {
      findMany: vi.fn().mockResolvedValue(STAFF_ROWS),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    staffAccount: { findMany: vi.fn().mockResolvedValue(ACTIVE_ACCOUNTS) },
    staffContentReceipt: { findMany: vi.fn().mockResolvedValue([]) },
    storeHealthSnapshot: {
      upsert: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
}

function makeService(
  prisma = makePrisma(),
  monoDay: unknown = MONO_DAY_RESPONSE,
  monoPrev: unknown = null,
) {
  const settings = { get: vi.fn().mockReturnValue(undefined) };
  const monoClient = {
    queryStoreMetrics: vi
      .fn()
      .mockImplementation((q: { dateStart: string }) =>
        q.dateStart === DATE ? monoDay : monoPrev,
      ),
  };
  const service = new StaffStoreHealthService(prisma as any, settings as any, monoClient as any);
  return { service, prisma, settings, monoClient };
}

const HQ_STAFF: StaffIdentity = {
  accountId: 'acc1',
  staffExtId: 649,
  scope: 'HQ',
  dealerId: 8,
  name: '总部运营',
  identities: [],
};

beforeEach(() => {});

describe('snapshotForDate（合成 + 幂等落库）', () => {
  it('双店合成：成熟店 YELLOW / 新店 RED；归因营收走 ACTIVE 绑定；精确键 upsert', async () => {
    const { service, prisma, monoClient } = makeService();
    const summary = await service.snapshotForDate(DATE);

    expect(summary).toMatchObject({ date: DATE, stores: 2, succeeded: 2, failed: 0 });
    expect(summary.grades).toEqual({ YELLOW: 1, RED: 1 });
    expect(monoClient.queryStoreMetrics).toHaveBeenCalledWith(
      expect.objectContaining({
        dateStart: DATE,
        dateEnd: DATE,
        dealerExternalIds: ['88', '89'],
      }),
    );
    // 前日 pass 供 prevValue（独立重算，不依赖快照历史）
    expect(monoClient.queryStoreMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ dateStart: '2026-12-08', dateEnd: '2026-12-08' }),
    );

    expect(prisma.storeHealthSnapshot.upsert).toHaveBeenCalledTimes(2);
    const call1 = prisma.storeHealthSnapshot.upsert.mock.calls[0][0];
    expect(call1.where).toEqual({ storeExternalId_date: { storeExternalId: 88, date: DATE } });

    // 门店A（成熟店）：acq=(0.8+1)/2=90；visit=(1+0.5)/2=75；perf=0.4×100（monoPerf 恒 null 只剩归因营收）；
    // team=(0.8333+1)/2=91.7；customer=100 → total 73.8 YELLOW
    expect(call1.create.grade).toBe('YELLOW');
    expect(call1.create.fiveScores).toEqual({
      acquisition: 90,
      visit: 75,
      performance: 40,
      team: 91.7,
      customer: 100,
    });
    expect(call1.create.totalScore).toBeCloseTo(73.8, 2);
    expect(call1.create.dealerExternalId).toBe(8);
    expect(call1.create.storeName).toBe('门店A');
    // metrics 记录：直归 + 绑定归因合并（100000+20000）；mono 当日有值、前日 null
    expect(call1.create.metrics.attributedRevenueFen).toEqual({ value: 120000, prevValue: 120000 });
    expect(call1.create.metrics.scanCount).toEqual({ value: 4, prevValue: null });
    expect(call1.create.metrics.couponRedeemRate).toEqual({ value: 0.5, prevValue: 0.5 });
    expect(call1.create.metrics.soldCount).toEqual({ value: 5, prevValue: null });
    // mono 无金额数据源的两键：条目在、值 null（非数据源级 null）
    expect(call1.create.metrics.performanceAmountFen).toEqual({ value: null, prevValue: null });
    expect(call1.create.metrics.soldAmountFen).toEqual({ value: null, prevValue: null });
    // scored missing（perf/content）+ mono meta.missingMetrics 透传（去重）
    expect(call1.create.missingMetrics).toEqual([
      'performanceAmountFen',
      'contentReceiptRate',
      'soldAmountFen',
    ]);

    // 门店B（新店宽基线）：mono 条目缺 → 相关键 null；无券/无任务/无复购 → 维 null
    const call2 = prisma.storeHealthSnapshot.upsert.mock.calls[1][0];
    expect(call2.where).toEqual({ storeExternalId_date: { storeExternalId: 89, date: DATE } });
    expect(call2.create.grade).toBe('RED');
    expect(call2.create.fiveScores).toEqual({
      acquisition: 0, // newBindingCount 0/新店目标 1
      visit: null,
      performance: 33.3, // 归因 50000×0.01/1500
      team: 0, // 活跃 0/1
      customer: null,
    });
    expect(call2.create.totalScore).toBeCloseTo(15.4, 1);
    expect(call2.create.dealerExternalId).toBeNull();
    expect(call2.create.metrics.soldCount).toBeNull(); // mono 条目缺失 → 数据源不可用
    expect(call2.create.missingMetrics).toEqual(
      expect.arrayContaining([
        'scanCount',
        'couponRedeemRate',
        'stockCouponRedeemedCount',
        'performanceAmountFen',
        'taskCompletionRate',
        'contentReceiptRate',
        'repurchaseRate',
      ]),
    );
  });

  it('幂等：同日重跑仍按 (storeExternalId,date) 精确键 upsert，无范围宽删', async () => {
    const { service, prisma } = makeService();
    await service.snapshotForDate(DATE);
    await service.snapshotForDate(DATE);
    expect(prisma.storeHealthSnapshot.upsert).toHaveBeenCalledTimes(4);
    const keys = prisma.storeHealthSnapshot.upsert.mock.calls.map(
      (c) =>
        (c[0] as { where: { storeExternalId_date: { storeExternalId: number } } }).where
          .storeExternalId_date.storeExternalId,
    );
    expect(keys).toEqual([88, 89, 88, 89]);
    expect(prisma.storeHealthSnapshot.deleteMany).not.toHaveBeenCalled();
  });

  it('mono 整批失败 → mono 指标全记 missing，商城域照常出分（不 block）', async () => {
    const { service, prisma } = makeService(makePrisma(), null, null);
    await service.snapshotForDate(DATE);
    const call1 = prisma.storeHealthSnapshot.upsert.mock.calls[0][0];
    // 门店A：scanCount 缺 → acq=100；stock 缺 → visit=100；monoPerf 缺 → perf=40（revenue 0.4）
    expect(call1.create.fiveScores).toEqual({
      acquisition: 100,
      visit: 100,
      performance: 40,
      team: 91.7,
      customer: 100,
    });
    // total = (15+20+12+18.34+15) = 80.34 → 80.3 → GREEN
    expect(call1.create.totalScore).toBeCloseTo(80.3, 1);
    expect(call1.create.grade).toBe('GREEN');
    expect(call1.create.metrics.scanCount).toBeNull();
    expect(call1.create.missingMetrics).toEqual(
      expect.arrayContaining(['scanCount', 'stockCouponRedeemedCount', 'performanceAmountFen']),
    );
  });

  it('单店落库失败：不回滚他店，抛错带失败店名（AgentRun 落 FAILED 走既有重试语义）', async () => {
    const { service, prisma } = makeService();
    prisma.storeHealthSnapshot.upsert
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('db down'));
    await expect(service.snapshotForDate(DATE)).rejects.toThrow(/门店B/);
    expect(prisma.storeHealthSnapshot.upsert).toHaveBeenCalledTimes(2); // 他店已落
  });

  it('date 缺省 = 昨日（UTC+8 口径）', async () => {
    const { service, monoClient } = makeService();
    await service.snapshotForDate();
    const yesterday = yesterdayStrUtc8(new Date());
    expect(monoClient.queryStoreMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ dateStart: yesterday, dateEnd: yesterday }),
    );
  });
});

describe('listForStaff（REST /api/staff/health 范围）', () => {
  const SNAPSHOT_ROWS = [
    {
      storeExternalId: 88,
      dealerExternalId: 8,
      storeName: '门店A',
      date: DATE,
      fiveScores: { acquisition: 90 },
      totalScore: 75.3,
      grade: 'YELLOW',
      metrics: { scanCount: { value: 4, prevValue: null } },
      missingMetrics: ['contentReceiptRate'],
      computedAt: new Date('2026-12-10T04:05:00.000Z'),
    },
  ];

  it('HQ=全部：无门店/经销商过滤，行映射双 id 序列化为字符串', async () => {
    const { service, prisma } = makeService();
    prisma.storeHealthSnapshot.findMany = vi.fn().mockResolvedValue(SNAPSHOT_ROWS);
    const res = await service.listForStaff(HQ_STAFF, { date: DATE, days: 1 });

    expect(res.scope).toBe('HQ');
    expect(res.dataDate).toBe(DATE);
    expect(prisma.storeHealthSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { date: { in: [DATE] } },
        orderBy: [{ date: 'desc' }, { storeName: 'asc' }],
      }),
    );
    expect(res.items[0]).toMatchObject({
      storeExternalId: '88',
      dealerExternalId: '8',
      grade: 'YELLOW',
    });
    expect(res.items[0].computedAt).toBe('2026-12-10T04:05:00.000Z');
    // 出参过契约（staffapp H4 消费形状）
    const parsed: StaffHealthResponse = StaffHealthResponseSchema.parse(res);
    expect(parsed.items).toHaveLength(1);
  });

  it('DEALER=辖区（dealerExternalId）；STORE/SELF=本店（StoreStaff → Store.externalId）', async () => {
    const { service, prisma } = makeService();
    prisma.storeHealthSnapshot.findMany = vi.fn().mockResolvedValue([]);

    const dealerStaff: StaffIdentity = { ...HQ_STAFF, scope: 'DEALER', dealerId: 8 };
    await service.listForStaff(dealerStaff, { date: DATE, days: 1 });
    expect(prisma.storeHealthSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { date: { in: [DATE] }, dealerExternalId: 8 } }),
    );

    prisma.storeStaff.findUnique.mockResolvedValue({
      id: 'ss1',
      storeId: 'store-1',
      storeExternalId: 88,
      isActive: true,
    });
    const storeStaff: StaffIdentity = { ...HQ_STAFF, scope: 'STORE' };
    const res = await service.listForStaff(storeStaff, { date: DATE, days: 7 });
    expect(prisma.storeStaff.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { externalId: 649 } }),
    );
    expect(prisma.store.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'store-1' } }),
    );
    expect(res.scope).toBe('STORE');
    expect(prisma.storeHealthSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { date: { in: expect.arrayContaining([DATE]) }, storeExternalId: 88 },
      }),
    );
    // days=7 → 7 个连续日期串
    const whereArg = prisma.storeHealthSnapshot.findMany.mock.calls[1][0] as {
      where: { date: { in: string[] } };
    };
    expect(whereArg.where.date.in).toHaveLength(7);
  });

  it('STORE/SELF 未关联门店档案 → 403（范围校验先于返回）', async () => {
    const { service } = makeService();
    const selfStaff: StaffIdentity = { ...HQ_STAFF, scope: 'SELF' };
    await expect(service.listForStaff(selfStaff, { date: DATE })).rejects.toThrow(
      ForbiddenBusinessException,
    );
  });

  it('SELF+guide（美导）→ 辖区视角：dealerExternalId 过滤、不查门店档案、响应 scope=DEALER', async () => {
    const { service, prisma } = makeService();
    prisma.storeHealthSnapshot.findMany = vi.fn().mockResolvedValue(SNAPSHOT_ROWS);

    const guideStaff: StaffIdentity = { ...HQ_STAFF, scope: 'SELF', identities: ['guide'] };
    const res = await service.listForStaff(guideStaff, { date: DATE, days: 1 });

    // 响应 scope=DEALER 是健康域视角（前端形态分流）；不落门店档案 lookup（无 403）
    expect(res.scope).toBe('DEALER');
    expect(prisma.storeStaff.findUnique).not.toHaveBeenCalled();
    expect(prisma.storeHealthSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { date: { in: [DATE] }, dealerExternalId: 8 },
      }),
    );
    const whereArg = prisma.storeHealthSnapshot.findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
    };
    expect(whereArg.where.storeExternalId).toBeUndefined();
    expect(res.items).toHaveLength(1);
  });

  it('SELF+guide 辖区无快照 → items 空数组，不 403', async () => {
    const { service } = makeService(); // storeHealthSnapshot.findMany 默认 []
    const guideStaff: StaffIdentity = { ...HQ_STAFF, scope: 'SELF', identities: ['guide'] };
    const res = await service.listForStaff(guideStaff, { date: DATE });
    expect(res.items).toEqual([]);
    expect(res.scope).toBe('DEALER');
  });

  it('SELF+expert（美容师）→ 本店行为不变：无门店档案仍 403 STAFF_HEALTH_NO_STORE_BINDING', async () => {
    const { service } = makeService(); // storeStaff.findUnique → null
    const expertStaff: StaffIdentity = { ...HQ_STAFF, scope: 'SELF', identities: ['expert'] };
    await expect(service.listForStaff(expertStaff, { date: DATE })).rejects.toMatchObject({
      errorCode: 'STAFF_HEALTH_NO_STORE_BINDING',
    });
  });

  it('date 缺省 = 昨日（UTC+8）；days 越界收敛 [1,90]', async () => {
    const { service, prisma } = makeService();
    prisma.storeHealthSnapshot.findMany = vi.fn().mockResolvedValue([]);

    const res = await service.listForStaff(HQ_STAFF, {});
    expect(res.dataDate).toBe(yesterdayStrUtc8(new Date()));

    await service.listForStaff(HQ_STAFF, { days: 500 });
    const whereArg = prisma.storeHealthSnapshot.findMany.mock.calls[1][0] as {
      where: { date: { in: string[] } };
    };
    expect(whereArg.where.date.in).toHaveLength(90);
  });
});
