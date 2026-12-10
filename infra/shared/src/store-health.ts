import { z } from 'zod';

// ============================================
// 门店健康度契约（H1+H2，方案 2026-12-10 拍板版 §二/§三）
//
// 三段职责：
// 1. store_metrics 拉取契约（meiliclub → mono，/open/mall/query/store_metrics 签名通道；
//    两仓 open_mall_contract 同步提交，mono 侧形状以本文件为准冻结）
// 2. StoreHealthSnapshot 快照行契约（store_health_snapshots 表行 + /api/staff/health 出参）
// 3. 五维合成/分档口径单源（达标率→五维分→加权综合分→色标；settings STORE_HEALTH 组可配，
//    代码侧默认值常量在此，消费点 catalog defaultValue 与其保持一致）
//
// 容错约定（M3-P0 教训：mono 数值 id + 业务键名差异，全指标 .nullish()/.catch 兜底，
// 绝不因 mono 域缺数 block 快照——缺指标进 missingMetrics，该维 null 照常出分）。
// ============================================

/** 快照/查询日期格式（自然日字符串，mono 侧按本地时区自然日含头含尾） */
export const STORE_HEALTH_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 五维固定序（引流/到店/业绩/团队/顾客；五维色标与综合分都按此序消费） */
export const STORE_HEALTH_DIMENSIONS = [
  'acquisition',
  'visit',
  'performance',
  'team',
  'customer',
] as const;
export type StoreHealthDimension = (typeof STORE_HEALTH_DIMENSIONS)[number];

// ─── 1. store_metrics 拉取契约 ────────────────────────────────────────────

/**
 * meiliclub → mono 入参（dealerExternalIds 空/缺 = 全部 isStore=1 门店）。
 * GET 查询串序列化约定：dateStart/dateEnd 原样；dealerExternalIds 以逗号连接单键传输
 * （dealerExternalIds=88,89），mono 侧 split(',') 解析后过滤空串。
 */
export const StoreMetricsQuerySchema = z.object({
  dateStart: z.string().regex(STORE_HEALTH_DATE_RE),
  dateEnd: z.string().regex(STORE_HEALTH_DATE_RE),
  dealerExternalIds: z.array(z.string().min(1)).max(1000).optional(),
});
export type StoreMetricsQuery = z.infer<typeof StoreMetricsQuerySchema>;

/** mono 逐指标：给不出就 null/缺键，绝不编造 0 */
// mono 侧实况（2026-12-10，PR xinnix/luolifen-mono#23）：performanceAmountFen/soldAmountFen
// 暂无金额数据源，恒 null 且列入响应 meta.missingMetrics——消费端按 missing 处理，勿断言非零。
const StoreMetricsFieldsSchema = z.object({
  performanceAmountFen: z.number().nullish(), // 窗口内业绩登记额（分；恒 null 占位）
  stockCouponRedeemedCount: z.number().nullish(), // 存量券核销数（verifyStoreId+verifyTime）
  soldCount: z.number().nullish(), // 售出件数（sold_records 按 soldDealerId）
  soldAmountFen: z.number().nullish(), // 售出金额（分；恒 null 占位）
  pointsBalanceTotal: z.number().nullish(), // 店内美容师积分余额合计
  scanCount: z.number().nullish(), // 员工扫码数（expert 经 user_expert.storeId、guide 经 user_guide.dealerId 归店；顾客扫码无门店锚点不返回）
});

/** 单店条目：metrics 整体坏 → {}（全缺）；item 整体坏 → null（该店 mono 域全缺） */
export const StoreMetricsItemSchema = z
  .object({
    dealerExternalId: z.string().min(1),
    metrics: StoreMetricsFieldsSchema.partial().catch({}),
  })
  .nullable()
  .catch(null);

/** store_metrics 响应顶层（mono 未上线/降级时 items 可能只有部分或为空） */
export const StoreMetricsResponseSchema = z.object({
  items: z.array(StoreMetricsItemSchema).catch([]),
  meta: z
    .object({ missingMetrics: z.array(z.string()).nullish() })
    .nullish()
    .catch(undefined),
});
export type StoreMetricsResponse = z.infer<typeof StoreMetricsResponseSchema>;

// ─── 2. 快照行 + /api/staff/health 出参契约 ───────────────────────────────

export const StoreHealthGradeSchema = z.enum(['GREEN', 'YELLOW', 'RED', 'UNKNOWN']);
export type StoreHealthGrade = z.infer<typeof StoreHealthGradeSchema>;

/** 快照指标条目：value/prevValue 任一不可算为 null；整个条目 null = 该指标当日数据源不可用 */
const StoreHealthMetricEntrySchema = z
  .object({
    value: z.number().nullish(),
    prevValue: z.number().nullish(),
  })
  .nullish()
  .catch(null);

/**
 * 快照行（store_health_snapshots 表行同形）：五维分 0-100 或 null=该维全缺；
 * grade 由 totalScore 对色标阈值分档（全缺 → UNKNOWN）；metrics 全量记录（含未参与打分的）。
 */
export const StoreHealthSnapshotSchema = z.object({
  dealerExternalId: z.string().nullish(),
  storeExternalId: z.string().min(1),
  storeName: z.string(),
  date: z.string().regex(STORE_HEALTH_DATE_RE),
  fiveScores: z
    .object({
      acquisition: z.number().min(0).max(100).nullish(),
      visit: z.number().min(0).max(100).nullish(),
      performance: z.number().min(0).max(100).nullish(),
      team: z.number().min(0).max(100).nullish(),
      customer: z.number().min(0).max(100).nullish(),
    })
    .partial()
    .catch({}),
  totalScore: z.number().min(0).max(100).nullish(),
  grade: StoreHealthGradeSchema.catch('UNKNOWN'),
  metrics: z.record(z.string(), StoreHealthMetricEntrySchema).catch({}),
  missingMetrics: z.array(z.string()).catch([]),
  computedAt: z.string().min(1),
});
export type StoreHealthSnapshot = z.infer<typeof StoreHealthSnapshotSchema>;

/** GET /api/staff/health 出参（staffapp H4 消费；范围过滤在 meiliclub 服务端） */
export const StaffHealthResponseSchema = z.object({
  scope: z.enum(['HQ', 'DEALER', 'STORE', 'SELF']),
  dataDate: z.string().regex(STORE_HEALTH_DATE_RE),
  items: z.array(StoreHealthSnapshotSchema),
});
export type StaffHealthResponse = z.infer<typeof StaffHealthResponseSchema>;

/** STORE_HEALTH_SNAPSHOT 触发器 AgentRun.output 摘要（审计页渲染用） */
export const StoreHealthSnapshotRunOutputSchema = z.object({
  date: z.string().regex(STORE_HEALTH_DATE_RE),
  stores: z.number().int(),
  succeeded: z.number().int(),
  failed: z.number().int(),
  /** 色标分布（GREEN/YELLOW/RED/UNKNOWN → 门店数） */
  grades: z.record(z.string(), z.number().int()),
  /** 缺失指标Top（按出现门店数降序，≤5；mono 未就绪/扫码粒度缺时可读） */
  missingTop: z.array(z.string()),
});

// ─── 3. 合成/分档口径单源（纯函数，双端一致）──────────────────────────────

/**
 * 默认配置（settings STORE_HEALTH 组同名 key 的代码侧兜底）：
 * - weights：五维权重的维级加权（综合分 = Σ(维分×权重)/Σ(权重)，缺维归一化）
 * - targets：每指标 [成熟店, 新店] 达标线（新店 = 店龄 < newStoreMonths 月，宽基线易达成）；
 *   *_YUAN 单位元（快照按分存），*Rate 为 0-1 比率
 * - gradeGreen/gradeYellow：totalScore ≥ green → GREEN，≥ yellow → YELLOW，否则 RED
 */
export const STORE_HEALTH_DEFAULTS = {
  weights: { acquisition: 0.15, visit: 0.2, performance: 0.3, team: 0.2, customer: 0.15 },
  targets: {
    scanCount: [5, 3],
    newBindingCount: [2, 1],
    couponRedeemRate: [0.3, 0.2],
    stockCouponRedeemedCount: [2, 1],
    attributedRevenueYuan: [3000, 1500],
    monoPerformanceYuan: [2000, 1000],
    activeStaffRate: [0.6, 0.5],
    taskCompletionRate: [0.6, 0.5],
    contentReceiptRate: [0.5, 0.3],
    repurchaseRate: [0.1, 0.05],
  },
  gradeGreen: 80,
  gradeYellow: 50,
  newStoreMonths: 3,
} as const;

/** 参与打分的指标 → 维度/达标线键（metrics 里其余指标只记录不参与；factor = 值×factor 对齐目标量纲） */
export const STORE_HEALTH_SCORED_METRICS = [
  { key: 'scanCount', dimension: 'acquisition', targetKey: 'scanCount', factor: 1 },
  { key: 'newBindingCount', dimension: 'acquisition', targetKey: 'newBindingCount', factor: 1 },
  { key: 'couponRedeemRate', dimension: 'visit', targetKey: 'couponRedeemRate', factor: 1 },
  {
    key: 'stockCouponRedeemedCount',
    dimension: 'visit',
    targetKey: 'stockCouponRedeemedCount',
    factor: 1,
  },
  {
    key: 'attributedRevenueFen',
    dimension: 'performance',
    targetKey: 'attributedRevenueYuan',
    factor: 0.01,
  },
  {
    key: 'performanceAmountFen',
    dimension: 'performance',
    targetKey: 'monoPerformanceYuan',
    factor: 0.01,
  },
  { key: 'activeStaffRate', dimension: 'team', targetKey: 'activeStaffRate', factor: 1 },
  { key: 'taskCompletionRate', dimension: 'team', targetKey: 'taskCompletionRate', factor: 1 },
  { key: 'contentReceiptRate', dimension: 'team', targetKey: 'contentReceiptRate', factor: 1 },
  { key: 'repurchaseRate', dimension: 'customer', targetKey: 'repurchaseRate', factor: 1 },
] as const;

/** settings 解析失败的每键兜底 = STORE_HEALTH_DEFAULTS（解析结果只在 [0,1]/正数等合法域采纳） */
export interface StoreHealthConfig {
  weights: Record<StoreHealthDimension, number>;
  targets: Record<string, [number, number]>;
  gradeGreen: number;
  gradeYellow: number;
  newStoreMonths: number;
}

const TARGET_SETTING_KEYS: Record<string, string> = {
  scanCount: 'SCAN',
  newBindingCount: 'BINDING',
  couponRedeemRate: 'COUPON_RATE',
  stockCouponRedeemedCount: 'STOCK_REDEEM',
  attributedRevenueYuan: 'REVENUE_YUAN',
  monoPerformanceYuan: 'MONO_PERF_YUAN',
  activeStaffRate: 'ACTIVE_RATE',
  taskCompletionRate: 'TASK_RATE',
  contentReceiptRate: 'CONTENT_RATE',
  repurchaseRate: 'REPURCHASE_RATE',
};

/**
 * settings STORE_HEALTH 组读取（get 返回字符串|undefined；缺/非法逐键回落默认值）。
 * 纯函数：api 服务用 SettingsService.get 注入，admin H3 可同源预览。
 */
export function resolveStoreHealthConfig(
  get: (key: string) => string | undefined,
): StoreHealthConfig {
  const num = (key: string, fallback: number, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
    const raw = get(key);
    if (raw === undefined || raw.trim() === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min || n > max) return fallback;
    return n;
  };

  const weights = { ...STORE_HEALTH_DEFAULTS.weights } as Record<StoreHealthDimension, number>;
  for (const dim of STORE_HEALTH_DIMENSIONS) {
    weights[dim] = num(`STORE_HEALTH_W_${dim.toUpperCase()}`, STORE_HEALTH_DEFAULTS.weights[dim], {
      min: 0,
      max: 1,
    });
  }

  const targets: Record<string, [number, number]> = {};
  for (const [targetKey, suffix] of Object.entries(TARGET_SETTING_KEYS)) {
    const [baseDef, newDef] = STORE_HEALTH_DEFAULTS.targets[targetKey as 'scanCount'];
    const base = num(`STORE_HEALTH_TARGET_${suffix}`, baseDef, { min: 0 });
    const isNew = num(`STORE_HEALTH_TARGET_${suffix}_NEW`, newDef, { min: 0 });
    targets[targetKey] = [base, isNew];
  }

  return {
    weights,
    targets,
    gradeGreen: num('STORE_HEALTH_GRADE_GREEN', STORE_HEALTH_DEFAULTS.gradeGreen, {
      min: 0,
      max: 100,
    }),
    gradeYellow: num('STORE_HEALTH_GRADE_YELLOW', STORE_HEALTH_DEFAULTS.gradeYellow, {
      min: 0,
      max: 100,
    }),
    newStoreMonths: num('STORE_HEALTH_NEW_STORE_MONTHS', STORE_HEALTH_DEFAULTS.newStoreMonths, {
      min: 0,
    }),
  };
}

export interface StoreHealthScoresInput {
  /** 指标键 → 当日值（null = 不可算/数据源缺失；未登记键忽略） */
  values: Record<string, number | null>;
  config: StoreHealthConfig;
  /** 店龄（月，Store.createdAt 距快照日；< newStoreMonths 用新店宽基线档） */
  storeAgeMonths: number;
  /** mono 侧 meta.missingMetrics 并入快照 missingMetrics */
  monoMissing?: string[];
}

export interface StoreHealthScores {
  fiveScores: Record<StoreHealthDimension, number | null>;
  totalScore: number | null;
  grade: StoreHealthGrade;
  missingMetrics: string[];
}

/**
 * 五维合成（口径单源）：
 * - 指标达标率 = clamp(值×factor / 达标线, 0, 1)（达标线 ≤0 时该指标视为缺失，防除零）
 * - 维分 = 维内可算指标的达标率均值 × 100；维内全缺 → null
 * - totalScore = Σ(维分×维权重)/Σ(参与维权重)；全维 null → null → UNKNOWN
 * - grade：totalScore ≥ gradeGreen → GREEN；≥ gradeYellow → YELLOW；否则 RED
 * - missingMetrics = 不可算的参与打分指标 ∪ mono meta.missingMetrics（去重保序）
 */
export function computeHealthScores(input: StoreHealthScoresInput): StoreHealthScores {
  const { values, config, storeAgeMonths } = input;
  const isNewStore = storeAgeMonths < config.newStoreMonths;
  const tier = isNewStore ? 1 : 0;

  const perDim: Record<StoreHealthDimension, { sum: number; count: number; missing: string[] }> = {
    acquisition: { sum: 0, count: 0, missing: [] },
    visit: { sum: 0, count: 0, missing: [] },
    performance: { sum: 0, count: 0, missing: [] },
    team: { sum: 0, count: 0, missing: [] },
    customer: { sum: 0, count: 0, missing: [] },
  };

  for (const m of STORE_HEALTH_SCORED_METRICS) {
    const value = values[m.key];
    if (value == null || !Number.isFinite(value)) {
      perDim[m.dimension].missing.push(m.key);
      continue;
    }
    const target = config.targets[m.targetKey]?.[tier];
    if (!target || target <= 0) {
      perDim[m.dimension].missing.push(m.key);
      continue;
    }
    const achievement = Math.min(1, Math.max(0, (value * m.factor) / target));
    perDim[m.dimension].sum += achievement;
    perDim[m.dimension].count += 1;
  }

  const fiveScores: Record<StoreHealthDimension, number | null> = {
    acquisition: null,
    visit: null,
    performance: null,
    team: null,
    customer: null,
  };
  let weightedSum = 0;
  let weightSum = 0;
  for (const dim of STORE_HEALTH_DIMENSIONS) {
    const d = perDim[dim];
    fiveScores[dim] = d.count > 0 ? Math.round((d.sum / d.count) * 1000) / 10 : null;
    if (d.count > 0) {
      weightedSum += fiveScores[dim]! * config.weights[dim];
      weightSum += config.weights[dim];
    }
  }

  const totalScore = weightSum > 0 ? Math.round((weightedSum / weightSum) * 10) / 10 : null;
  const grade: StoreHealthGrade =
    totalScore == null
      ? 'UNKNOWN'
      : totalScore >= config.gradeGreen
        ? 'GREEN'
        : totalScore >= config.gradeYellow
          ? 'YELLOW'
          : 'RED';

  const missing = new Set<string>();
  for (const dim of STORE_HEALTH_DIMENSIONS) perDim[dim].missing.forEach((k) => missing.add(k));
  for (const k of input.monoMissing ?? []) missing.add(k);

  return {
    fiveScores,
    totalScore,
    grade,
    missingMetrics: [...missing],
  };
}
