import { describe, expect, it } from 'vitest';
import {
  StoreMetricsQuerySchema,
  StoreMetricsResponseSchema,
  StoreHealthSnapshotSchema,
  StaffHealthResponseSchema,
  resolveStoreHealthConfig,
  computeHealthScores,
  STORE_HEALTH_DEFAULTS,
  type StoreHealthConfig,
} from './store-health.js';

/**
 * 门店健康度契约单测：mono 侧真实形状假载荷（数值型 id 序列化成字符串 + 业务键名，
 * 防 M3-P0 死信教训）+ 合成/分档口径（达标线边界/店龄分档/缺指标归一化/mono null 容错）。
 */

/** mono /open/mall/query/store_metrics 真实形状夹具（指标全给） */
const MONO_FULL_PAYLOAD = {
  items: [
    {
      dealerExternalId: '88',
      metrics: {
        performanceAmountFen: null, // mono 无金额数据源，恒 null（mono worker 实况 2026-12-10）
        stockCouponRedeemedCount: 3,
        soldCount: 12,
        soldAmountFen: null, // 同上
        pointsBalanceTotal: 4000,
        scanCount: 7,
      },
    },
    // 部分指标给不出：缺键而非编 0（mono 契约约定）
    {
      dealerExternalId: '89',
      metrics: {
        scanCount: null,
      },
    },
  ],
  meta: { missingMetrics: ['performanceAmountFen', 'soldAmountFen'] },
};

function defaultConfig(overrides: Partial<StoreHealthConfig> = {}): StoreHealthConfig {
  const base = resolveStoreHealthConfig(() => undefined);
  return { ...base, ...overrides };
}

describe('StoreMetricsQuerySchema（meiliclub → mono 入参）', () => {
  it('合法窗口 + 可选 dealerExternalIds', () => {
    expect(
      StoreMetricsQuerySchema.parse({ dateStart: '2026-12-09', dateEnd: '2026-12-09' }),
    ).toEqual({ dateStart: '2026-12-09', dateEnd: '2026-12-09' });
    expect(
      StoreMetricsQuerySchema.parse({
        dateStart: '2026-12-09',
        dateEnd: '2026-12-09',
        dealerExternalIds: ['88', '89'],
      }).dealerExternalIds,
    ).toEqual(['88', '89']);
  });

  it('非 YYYY-MM-DD 日期拒绝', () => {
    expect(() =>
      StoreMetricsQuerySchema.parse({ dateStart: '2026/12/09', dateEnd: '2026-12-09' }),
    ).toThrow();
    expect(() =>
      StoreMetricsQuerySchema.parse({ dateStart: '2026-12-09T00:00:00Z', dateEnd: '2026-12-09' }),
    ).toThrow();
  });
});

describe('StoreMetricsResponseSchema（mono 真实载荷形状）', () => {
  it('全量/部分指标载荷通过，null 指标保留为 null', () => {
    const r = StoreMetricsResponseSchema.parse(MONO_FULL_PAYLOAD);
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toEqual({
      dealerExternalId: '88',
      metrics: {
        performanceAmountFen: null,
        stockCouponRedeemedCount: 3,
        soldCount: 12,
        soldAmountFen: null,
        pointsBalanceTotal: 4000,
        scanCount: 7,
      },
    });
    expect(r.items[1]?.metrics).toEqual({ scanCount: null });
    expect(r.meta?.missingMetrics).toEqual(['performanceAmountFen', 'soldAmountFen']);
  });

  it('mono 未上线/降级：metrics 垃圾 → {}，item 垃圾 → null，items 非数组 → []（不抛）', () => {
    const degraded = StoreMetricsResponseSchema.parse({
      items: [
        { dealerExternalId: '88', metrics: { performanceAmountFen: 'abc' } },
        { dealerExternalId: 42, foo: 'bar' },
        null,
      ],
      meta: null,
    });
    expect(degraded.items[0]).toEqual({ dealerExternalId: '88', metrics: {} });
    expect(degraded.items[1]).toBeNull();
    expect(degraded.items[2]).toBeNull();

    expect(StoreMetricsResponseSchema.parse({}).items).toEqual([]);
  });
});

describe('StoreHealthSnapshotSchema + StaffHealthResponseSchema', () => {
  const ROW = {
    dealerExternalId: '8',
    storeExternalId: '88',
    storeName: '罗丽芬滨江银泰店',
    date: '2026-12-09',
    fiveScores: { acquisition: 66.7, visit: null, performance: 100, team: 40, customer: 0 },
    totalScore: 55.3,
    grade: 'YELLOW',
    metrics: {
      scanCount: { value: 2, prevValue: 3 },
      couponRedeemRate: { value: 0.25, prevValue: null },
      performanceAmountFen: null,
    },
    missingMetrics: ['scanCount', 'performanceAmountFen'],
    computedAt: '2026-12-10T04:05:00.000Z',
  };

  it('快照行完整载荷 round-trip', () => {
    expect(StoreHealthSnapshotSchema.parse(ROW)).toEqual(ROW);
  });

  it('快照行容错：metrics 条目垃圾 → null，grade 非法 → UNKNOWN，fiveScores 缺键允许', () => {
    const r = StoreHealthSnapshotSchema.parse({
      ...ROW,
      fiveScores: { acquisition: 50 },
      grade: 'PURPLE',
      metrics: { scanCount: { value: 'x' }, couponRedeemRate: 42 },
    });
    expect(r.grade).toBe('UNKNOWN');
    expect(r.metrics.scanCount).toBeNull();
    expect(r.metrics.couponRedeemRate).toBeNull();
    expect(r.fiveScores).toEqual({ acquisition: 50 });
  });

  it('REST 出参（scope/dataDate/items）通过；scope 越界拒绝', () => {
    expect(
      StaffHealthResponseSchema.parse({ scope: 'DEALER', dataDate: '2026-12-09', items: [ROW] }),
    ).toEqual({ scope: 'DEALER', dataDate: '2026-12-09', items: [ROW] });
    expect(() =>
      StaffHealthResponseSchema.parse({ scope: 'ALL', dataDate: '2026-12-09', items: [] }),
    ).toThrow();
  });
});

describe('resolveStoreHealthConfig（settings 读取 + 默认兜底）', () => {
  it('未配置 → 全默认', () => {
    expect(resolveStoreHealthConfig(() => undefined)).toEqual({
      weights: { ...STORE_HEALTH_DEFAULTS.weights },
      targets: { ...STORE_HEALTH_DEFAULTS.targets },
      gradeGreen: 80,
      gradeYellow: 50,
      newStoreMonths: 3,
    });
  });

  it('合法配置采纳；空串/非法值逐键回落默认', () => {
    const settings: Record<string, string> = {
      STORE_HEALTH_W_PERFORMANCE: '0.4',
      STORE_HEALTH_TARGET_SCAN: '10',
      STORE_HEALTH_TARGET_SCAN_NEW: '6',
      STORE_HEALTH_GRADE_GREEN: '90',
      STORE_HEALTH_W_VISIT: 'not-a-number',
      STORE_HEALTH_TARGET_REVENUE_YUAN: '',
    };
    const c = resolveStoreHealthConfig((k) => settings[k]);
    expect(c.weights.performance).toBe(0.4);
    expect(c.targets.scanCount).toEqual([10, 6]);
    expect(c.gradeGreen).toBe(90);
    expect(c.weights.visit).toBe(STORE_HEALTH_DEFAULTS.weights.visit);
    expect(c.targets.attributedRevenueYuan).toEqual(
      STORE_HEALTH_DEFAULTS.targets.attributedRevenueYuan,
    );
  });

  it('越界值回落（权重 >1、负数达标线）', () => {
    const c = resolveStoreHealthConfig((k) =>
      k === 'STORE_HEALTH_W_TEAM' ? '1.5' : k === 'STORE_HEALTH_TARGET_BINDING' ? '-2' : undefined,
    );
    expect(c.weights.team).toBe(STORE_HEALTH_DEFAULTS.weights.team);
    expect(c.targets.newBindingCount[0]).toBe(STORE_HEALTH_DEFAULTS.targets.newBindingCount[0]);
  });
});

describe('computeHealthScores（五维合成/分档口径单源）', () => {
  it('全部指标恰达标 → 五维 100、综合 100、GREEN', () => {
    const r = computeHealthScores({
      values: {
        scanCount: 5,
        newBindingCount: 2,
        couponRedeemRate: 0.3,
        stockCouponRedeemedCount: 2,
        attributedRevenueFen: 300000,
        performanceAmountFen: 200000,
        activeStaffRate: 0.6,
        taskCompletionRate: 0.6,
        contentReceiptRate: 0.5,
        repurchaseRate: 0.1,
      },
      config: defaultConfig(),
      storeAgeMonths: 12,
    });
    expect(r.fiveScores).toEqual({
      acquisition: 100,
      visit: 100,
      performance: 100,
      team: 100,
      customer: 100,
    });
    expect(r.totalScore).toBe(100);
    expect(r.grade).toBe('GREEN');
    expect(r.missingMetrics).toEqual([]);
  });

  it('达标线边界：总分 50 → YELLOW、恰 80 → GREEN、低于黄档 → RED', () => {
    // 各指标 = 达标线 × 0.5 → 五维各 50 → 综合 50
    const valsHalf: Record<string, number> = {
      scanCount: 2.5,
      newBindingCount: 1,
      couponRedeemRate: 0.15,
      stockCouponRedeemedCount: 1,
      attributedRevenueFen: 150000,
      performanceAmountFen: 100000,
      activeStaffRate: 0.3,
      taskCompletionRate: 0.3,
      contentReceiptRate: 0.25,
      repurchaseRate: 0.05,
    };
    const half = computeHealthScores({
      values: valsHalf,
      config: defaultConfig(),
      storeAgeMonths: 12,
    });
    expect(half.totalScore).toBe(50);
    expect(half.grade).toBe('YELLOW');

    // 各指标 = 达标线 × 0.8 → 综合 80（绿档边界含）→ GREEN
    const vals80: Record<string, number> = {
      scanCount: 4,
      newBindingCount: 1.6,
      couponRedeemRate: 0.24,
      stockCouponRedeemedCount: 1.6,
      attributedRevenueFen: 240000,
      performanceAmountFen: 160000,
      activeStaffRate: 0.48,
      taskCompletionRate: 0.48,
      contentReceiptRate: 0.4,
      repurchaseRate: 0.08,
    };
    const atGreen = computeHealthScores({
      values: vals80,
      config: defaultConfig(),
      storeAgeMonths: 12,
    });
    expect(atGreen.totalScore).toBe(80);
    expect(atGreen.grade).toBe('GREEN');

    const low = computeHealthScores({
      values: {
        scanCount: 1,
        newBindingCount: 1,
        couponRedeemRate: 0.1,
        stockCouponRedeemedCount: 1,
        attributedRevenueFen: 100000,
        performanceAmountFen: 50000,
        activeStaffRate: 0.2,
        taskCompletionRate: 0.3,
        contentReceiptRate: 0.1,
        repurchaseRate: 0.02,
      },
      config: defaultConfig(),
      storeAgeMonths: 12,
    });
    expect(low.totalScore).toBeLessThan(50);
    expect(low.grade).toBe('RED');
  });

  it('超达标封顶：10 倍达标不把综合分推过 100', () => {
    const over = computeHealthScores({
      values: {
        scanCount: 50,
        newBindingCount: 20,
        couponRedeemRate: 3,
        stockCouponRedeemedCount: 20,
        attributedRevenueFen: 3_000_000,
        performanceAmountFen: 2_000_000,
        activeStaffRate: 6,
        taskCompletionRate: 6,
        contentReceiptRate: 5,
        repurchaseRate: 1,
      },
      config: defaultConfig(),
      storeAgeMonths: 12,
    });
    expect(over.totalScore).toBe(100);
    expect(over.grade).toBe('GREEN');
  });

  it('店龄分档：新店（<3 月）切宽基线档，同值得分更高', () => {
    const values = { scanCount: 3, newBindingCount: 2 };
    const mature = computeHealthScores({
      values,
      config: defaultConfig(),
      storeAgeMonths: 12,
    });
    const fresh = computeHealthScores({ values, config: defaultConfig(), storeAgeMonths: 2 });
    expect(mature.fiveScores.acquisition).toBe(((3 / 5 + 2 / 2) / 2) * 100);
    expect(fresh.fiveScores.acquisition).toBe(100);
    expect(fresh.fiveScores.acquisition! > mature.fiveScores.acquisition!).toBe(true);
    // 分档线本身可配
    const aged = computeHealthScores({
      values,
      config: defaultConfig({ newStoreMonths: 1 }),
      storeAgeMonths: 2,
    });
    expect(aged.fiveScores.acquisition).toBe(mature.fiveScores.acquisition);
  });

  it('缺指标归一化：单维内缺一项按剩余均值，整维全缺 → 维 null，totalScore 按参与权重归一化', () => {
    const r = computeHealthScores({
      values: {
        scanCount: null,
        newBindingCount: 2, // acquisition 只有这一项可算 → 维 100
        couponRedeemRate: 0.3,
        stockCouponRedeemedCount: null, // visit = 100（剩余均值）
        // performance/team/customer 全缺 → null
      },
      config: defaultConfig(),
      storeAgeMonths: 12,
      monoMissing: ['scanCount'],
    });
    expect(r.fiveScores.acquisition).toBe(100);
    expect(r.fiveScores.visit).toBe(100);
    expect(r.fiveScores.performance).toBeNull();
    expect(r.fiveScores.team).toBeNull();
    expect(r.fiveScores.customer).toBeNull();
    expect(r.totalScore).toBe(100); // 缺维权重剔除后归一化
    expect(r.grade).toBe('GREEN');
    // scanCount（值为 null）+ visit 内缺失项 + 未传维度的全部指标（打分表顺序）
    expect(r.missingMetrics).toEqual([
      'scanCount',
      'stockCouponRedeemedCount',
      'attributedRevenueFen',
      'performanceAmountFen',
      'activeStaffRate',
      'taskCompletionRate',
      'contentReceiptRate',
      'repurchaseRate',
    ]);
  });

  it('全缺 → UNKNOWN；missingMetrics 与 mono meta 合并去重', () => {
    const r = computeHealthScores({
      values: {},
      config: defaultConfig(),
      storeAgeMonths: 12,
      monoMissing: ['scanCount', 'performanceAmountFen'],
    });
    expect(r.totalScore).toBeNull();
    expect(r.grade).toBe('UNKNOWN');
    // 全部参与打分指标缺失（打分表顺序）∪ mono meta（去重）
    expect(r.missingMetrics).toEqual([
      'scanCount',
      'newBindingCount',
      'couponRedeemRate',
      'stockCouponRedeemedCount',
      'attributedRevenueFen',
      'performanceAmountFen',
      'activeStaffRate',
      'taskCompletionRate',
      'contentReceiptRate',
      'repurchaseRate',
    ]);
    expect(Object.values(r.fiveScores).every((v) => v === null)).toBe(true);
  });

  it('自定义色标阈值生效（绿 90）', () => {
    const r = computeHealthScores({
      values: { repurchaseRate: 0.1 },
      config: defaultConfig({ gradeGreen: 90, gradeYellow: 30 }),
      storeAgeMonths: 12,
    });
    expect(r.totalScore).toBe(100);
    expect(r.grade).toBe('GREEN');
    const y = computeHealthScores({
      values: { repurchaseRate: 0.03 },
      config: defaultConfig({ gradeGreen: 90, gradeYellow: 30 }),
      storeAgeMonths: 12,
    });
    expect(y.totalScore).toBe(30);
    expect(y.grade).toBe('YELLOW');
  });
});
