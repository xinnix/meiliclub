import { z } from 'zod';

/**
 * 测肤域契约（管线从开颜 beauty.ts 肤质部分移植；问卷换 demo / 定制方案 §7.3 的四题）。
 * 原则：AI 只产草稿——VLM 输出先过这里的 zod，再落业务表。
 * 口径：模型只产 1-5 档位整数；档位中文文案与 0-100 展示分都由这里派生，口径统一。
 * 单位约定：价格一律「元」（数字），入库换算成分（Fen）。
 */

// ─── 六项指标 ─────────────────────────────────────────────────────

/**
 * 六项指标统一为 1-5 级。方向约定（用于问数与对比，不能反）：
 * hydration 水分（越高越好）· oil 油分（中性刻度）· pore 毛孔（越低越好）·
 * texture 细腻度（越高越好）· tone 肤色均匀度（越高越好）· sensitivity 敏感度（越低越好）
 */
export const SKIN_METRIC_KEYS = [
  'hydration',
  'oil',
  'pore',
  'texture',
  'tone',
  'sensitivity',
] as const;
export type SkinMetricKey = (typeof SKIN_METRIC_KEYS)[number];

export const SKIN_METRIC_LABELS: Record<SkinMetricKey, string> = {
  hydration: '水分',
  oil: '油分',
  pore: '毛孔',
  texture: '细腻度',
  tone: '肤色均匀',
  sensitivity: '敏感度',
};

/** 越低越好的指标（其余默认越高越好；oil 为中性刻度不参与好坏判断） */
export const SKIN_METRICS_LOWER_IS_BETTER: readonly SkinMetricKey[] = ['pore', 'sensitivity'];
export const SKIN_METRICS_NEUTRAL: readonly SkinMetricKey[] = ['oil'];

export const SkinMetricSchema = z.object({
  level: z.number().int().min(1).max(5),
  label: z.string().min(1).max(12), // 中文档位描述，如「偏低」
});
export type SkinMetric = z.infer<typeof SkinMetricSchema>;

export const SkinMetricsSchema = z.object({
  hydration: SkinMetricSchema,
  oil: SkinMetricSchema,
  pore: SkinMetricSchema,
  texture: SkinMetricSchema,
  tone: SkinMetricSchema,
  sensitivity: SkinMetricSchema,
});
export type SkinMetrics = z.infer<typeof SkinMetricsSchema>;

/** 报告正文：VLM 的输出形状，也是落库字段的形状 */
export const SkinReportDataSchema = z.object({
  metrics: SkinMetricsSchema,
  skinType: z.string().min(1).max(20),
  concerns: z.array(z.string().min(1).max(20)).max(8),
  summary: z.string().min(1).max(200), // 一句话评估（合规措辞）
  advice: z.array(z.string().min(1).max(80)).max(6), // 护理建议
});
export type SkinReportData = z.infer<typeof SkinReportDataSchema>;

/** 合规红线：只做初步评估与护理建议，报告正文出现这些词即判不合规（需重生成或替换） */
export const SKIN_REPORT_FORBIDDEN_WORDS = [
  '诊断',
  '治疗',
  '治愈',
  '疗效',
  '根治',
  '药用',
  '处方',
  '消炎',
  '杀菌',
  '医美',
] as const;

export function skinReportTextOf(data: SkinReportData): string {
  return [data.summary, ...data.advice].join('\n');
}

export function findSkinReportViolations(data: SkinReportData): string[] {
  const text = skinReportTextOf(data);
  return SKIN_REPORT_FORBIDDEN_WORDS.filter((w) => text.includes(w));
}

/** 指标好坏方向：higher = 越高越好，lower = 越低越好，neutral = 中性刻度（不判好坏） */
export type SkinMetricDirection = 'higher' | 'lower' | 'neutral';

export function skinMetricDirection(key: SkinMetricKey): SkinMetricDirection {
  if (SKIN_METRICS_LOWER_IS_BETTER.includes(key)) return 'lower';
  if (SKIN_METRICS_NEUTRAL.includes(key)) return 'neutral';
  return 'higher';
}

/**
 * 六项指标的档位文案。模型只给 1-5 的档位，文案在这里生成，保证口径统一。
 * 下标 = 档位 - 1。
 */
export const SKIN_METRIC_LEVEL_LABELS: Record<SkinMetricKey, readonly string[]> = {
  hydration: ['很低', '偏低', '一般', '充足', '很充足'],
  oil: ['偏干', '偏干', '适中', '偏油', '很油'],
  pore: ['细致', '较细', '一般', '明显', '粗大'],
  texture: ['粗糙', '较粗糙', '一般', '较细腻', '细腻'],
  tone: ['不均', '较不均', '一般', '较均匀', '均匀'],
  sensitivity: ['耐受', '较耐受', '一般', '偏敏感', '敏感'],
};

const SkinLevelSchema = z.number().int().min(1).max(5);

export type SkinMetricLevels = Record<SkinMetricKey, number>;

export const SkinMetricLevelsSchema = z.object({
  hydration: SkinLevelSchema,
  oil: SkinLevelSchema,
  pore: SkinLevelSchema,
  texture: SkinLevelSchema,
  tone: SkinLevelSchema,
  sensitivity: SkinLevelSchema,
});

export function skinMetricLabel(key: SkinMetricKey, level: number): string {
  const labels = SKIN_METRIC_LEVEL_LABELS[key];
  return labels[Math.min(Math.max(level, 1), labels.length) - 1];
}

export function buildSkinMetrics(levels: SkinMetricLevels): SkinMetrics {
  return {
    hydration: { level: levels.hydration, label: skinMetricLabel('hydration', levels.hydration) },
    oil: { level: levels.oil, label: skinMetricLabel('oil', levels.oil) },
    pore: { level: levels.pore, label: skinMetricLabel('pore', levels.pore) },
    texture: { level: levels.texture, label: skinMetricLabel('texture', levels.texture) },
    tone: { level: levels.tone, label: skinMetricLabel('tone', levels.tone) },
    sensitivity: {
      level: levels.sensitivity,
      label: skinMetricLabel('sensitivity', levels.sensitivity),
    },
  };
}

/** 软测肤：VLM 的输出——六项档位 + 文字结论（紧凑） */
export const SkinAssessmentSchema = z.object({
  levels: SkinMetricLevelsSchema,
  skinType: z.string().min(1).max(20),
  concerns: z.array(z.string().min(1).max(20)).max(8),
  summary: z.string().min(1).max(200),
  advice: z.array(z.string().min(1).max(80)).max(6),
});
export type SkinAssessment = z.infer<typeof SkinAssessmentSchema>;

export function toSkinReportData(assessment: SkinAssessment): SkinReportData {
  return {
    metrics: buildSkinMetrics(assessment.levels),
    skinType: assessment.skinType,
    concerns: assessment.concerns,
    summary: assessment.summary,
    advice: assessment.advice,
  };
}

// ─── 展示分（0-100，仅供雷达图 / 指标条展示）────────────────────

/**
 * 档位 → 0-100 展示分：按指标方向确定性派生（越高越好 = 档位×20；越低越好反向），
 * 中性刻度（油分）取档位本身。这是软测肤的观感呈现，不是仪器测量值，页面需带说明。
 */
export function skinMetricDisplayScore(key: SkinMetricKey, level: number): number {
  const clamped = Math.min(Math.max(Math.round(level), 1), 5);
  const good = skinMetricDirection(key) === 'lower' ? 6 - clamped : clamped;
  return good * 20;
}

/** 报告页六项一次算齐：key / 中文标签 / 档位 / 档位文案 / 展示分 / 方向（低分高亮用） */
export interface SkinMetricView {
  key: SkinMetricKey;
  name: string;
  level: number;
  levelLabel: string;
  score: number;
  direction: SkinMetricDirection;
}

export function toSkinMetricViews(metrics: SkinMetrics): SkinMetricView[] {
  return SKIN_METRIC_KEYS.map((key) => ({
    key,
    name: SKIN_METRIC_LABELS[key],
    level: metrics[key].level,
    levelLabel: metrics[key].label,
    score: skinMetricDisplayScore(key, metrics[key].level),
    direction: skinMetricDirection(key),
  }));
}

// ─── 推荐方案 ─────────────────────────────────────────────────────

/** 推荐项的类别：service = 到店项目（SkinServiceItem，凭券到店）；goods = 商城商品（可下单） */
export const SkinRecommendKindSchema = z.enum(['service', 'goods']);
export type SkinRecommendKind = z.infer<typeof SkinRecommendKindSchema>;

export const SkinRecommendSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        name: z.string().min(1).max(60),
        reason: z.string().min(1).max(80),
        price: z.number().nonnegative(), // 元（展示用；下单时后端按目录重新校验）
        kind: SkinRecommendKindSchema,
      }),
    )
    .max(6),
});
export type SkinRecommend = z.infer<typeof SkinRecommendSchema>;

// ─── 软测肤问卷（固定四题，C 端页面与接口共用；文案与 demo / 定制方案 §7.3 一致）──

export const SKIN_QUESTIONNAIRE = [
  {
    key: 'selfSkinType',
    question: '你觉得自己是',
    options: ['偏干', '偏油', '混合', '敏感'],
  },
  {
    key: 'mainConcern',
    question: '最近最困扰你的是',
    options: ['干燥起皮', '泛红刺痛', '暗沉', '出油毛孔'],
  },
  {
    key: 'environment',
    question: '平时待在',
    options: ['空调房久坐', '户外多', '干燥地区', '湿润地区'],
  },
  {
    key: 'skincareHabit',
    question: '你的护肤习惯',
    options: ['精简护肤', '多步护肤', '常做医美', '基本不护肤'],
  },
] as const;
export type SkinQuestionKey = (typeof SKIN_QUESTIONNAIRE)[number]['key'];

export const SkinQuestionnaireAnswersSchema = z.object(
  Object.fromEntries(SKIN_QUESTIONNAIRE.map((q) => [q.key, z.string().min(1).max(20)])) as Record<
    SkinQuestionKey,
    z.ZodString
  >,
);
export type SkinQuestionnaireAnswers = z.infer<typeof SkinQuestionnaireAnswersSchema>;

// ============================================
// 到店服务项目（测肤报告推荐的 service 项，Admin 可维护）
// ============================================

export const SkinServiceItemStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export type SkinServiceItemStatus = z.infer<typeof SkinServiceItemStatusSchema>;

/** 测肤困扰六词表——到店项目与商品标签共用（concerns 数组元素约束） */
export const SKIN_CONCERN_OPTIONS = [
  '缺水干燥',
  '泛红敏感',
  '毛孔粗大',
  '肤色暗沉',
  '细纹',
  '痘痘',
] as const;
export type SkinConcernOption = (typeof SKIN_CONCERN_OPTIONS)[number];

export const SkinConcernListSchema = z.array(z.string().min(1).max(20)).max(6).default([]);

// ─── 服务项目分类（两级：parentId=null 一级；parentId 非空 二级）───

export const ServiceCategoryStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export type ServiceCategoryStatus = z.infer<typeof ServiceCategoryStatusSchema>;

export const CreateServiceCategorySchema = z.object({
  name: z.string().trim().min(1, '分类名称不能为空').max(30),
  parentId: z.string().min(1).nullable().optional(),
  sort: z.number().int().optional().default(0),
  status: ServiceCategoryStatusSchema.optional().default('ACTIVE'),
});
export type CreateServiceCategoryInput = z.infer<typeof CreateServiceCategorySchema>;

export const UpdateServiceCategorySchema = z.object({
  name: z.string().trim().min(1).max(30).optional(),
  parentId: z.string().min(1).nullable().optional(),
  sort: z.number().int().optional(),
  status: ServiceCategoryStatusSchema.optional(),
});
export type UpdateServiceCategoryInput = z.infer<typeof UpdateServiceCategorySchema>;

const SkinServiceItemImagesSchema = z.array(z.string().min(1)).max(9);
const SkinServiceItemStoreIdsSchema = z.array(z.string().min(1)).max(200);

export const CreateSkinServiceItemSchema = z.object({
  name: z.string().min(1, '项目名称不能为空').max(60),
  category: z.string().max(30).optional(),
  categoryId: z.string().min(1).nullable().optional(),
  description: z.string().max(500).optional(),
  durationMin: z.number().int().min(0).max(600).optional(),
  priceFen: z.number().int().min(0),
  originalPriceFen: z.number().int().min(0).nullable().optional(),
  coverImage: z.string().optional(),
  images: SkinServiceItemImagesSchema.optional().default([]),
  concerns: SkinConcernListSchema.optional(),
  status: SkinServiceItemStatusSchema.optional().default('ACTIVE'),
  sort: z.number().int().optional().default(0),
  storeIds: SkinServiceItemStoreIdsSchema.optional(),
});
export type CreateSkinServiceItemInput = z.infer<typeof CreateSkinServiceItemSchema>;

export const UpdateSkinServiceItemSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  category: z.string().max(30).nullable().optional(),
  categoryId: z.string().min(1).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  durationMin: z.number().int().min(0).max(600).nullable().optional(),
  priceFen: z.number().int().min(0).optional(),
  originalPriceFen: z.number().int().min(0).nullable().optional(),
  coverImage: z.string().nullable().optional(),
  images: SkinServiceItemImagesSchema.optional(),
  concerns: SkinConcernListSchema.optional(),
  status: SkinServiceItemStatusSchema.optional(),
  sort: z.number().int().optional(),
  storeIds: SkinServiceItemStoreIdsSchema.optional(),
});
export type UpdateSkinServiceItemInput = z.infer<typeof UpdateSkinServiceItemSchema>;

// ============================================
// 护肤 tips（skin_tips，2026-12-10）：小程序首页「今日一句」兜底位运营库。
// admin CRUD 供给，GET /home/tips 按肤质/季节/偏好打分发池；出参仅 {id, content}。
// ============================================

export const SkinTipStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);
export type SkinTipStatus = z.infer<typeof SkinTipStatusSchema>;

/** tips 肤质词表（同 SkinReport.skinType 的 VLM 输出词表，skin-prompts.ts）；空数组=全肤质通用 */
export const SKIN_TIP_SKIN_TYPE_OPTIONS = ['干性', '油性', '混合性', '敏感性'] as const;
export type SkinTipSkinTypeOption = (typeof SKIN_TIP_SKIN_TYPE_OPTIONS)[number];

export const SkinTipSeasonSchema = z.enum(['SPRING', 'SUMMER', 'AUTUMN', 'WINTER']);
export type SkinTipSeason = z.infer<typeof SkinTipSeasonSchema>;
export const SKIN_TIP_SEASON_OPTIONS: ReadonlyArray<SkinTipSeason> = [
  'SPRING',
  'SUMMER',
  'AUTUMN',
  'WINTER',
];

/** tips 标签（自由词）；favorites/taboo 命中按标签词匹配，词表开放 */
export const SkinTipTagListSchema = z.array(z.string().trim().min(1).max(12)).max(10).default([]);

/**
 * 「医疗功效宣称」词表（worker 起草，2026-12-10；常量而非平台参数——
 * 护肤 tips 是品牌自营文案，风险面固定，配置化收益低。位置：shared skin.ts，
 * API admin 保存校验与运营自检同源）。与 KF 违禁词（KfComplianceService，可配置）
 * 及测肤报告词表（SKIN_REPORT_FORBIDDEN_WORDS）互不替代、叠加生效。
 */
export const SKIN_TIP_MEDICAL_CLAIM_WORDS = [
  '治疗',
  '治愈',
  '根治',
  '消炎',
  '抗炎',
  '抗菌',
  '杀菌',
  '祛斑',
  '祛痘',
  '祛疤',
  '医学',
  '医疗',
  '处方',
  '药用',
  '疗效',
  '特效',
  '诊断',
  '抗敏',
] as const;

/** tips 内容医疗词自检（子串匹配，同 findSkinReportViolations 口径） */
export function findSkinTipMedicalViolations(content: string): string[] {
  return SKIN_TIP_MEDICAL_CLAIM_WORDS.filter((w) => content.includes(w));
}

export const CreateSkinTipSchema = z.object({
  content: z.string().trim().min(1, '内容不能为空').max(36, '今日一句最长 36 字'),
  skinTypes: z.array(z.enum(SKIN_TIP_SKIN_TYPE_OPTIONS)).max(4).default([]),
  seasons: z.array(SkinTipSeasonSchema).max(4).default([]),
  tags: SkinTipTagListSchema.optional(),
  status: SkinTipStatusSchema.optional().default('ACTIVE'),
  sort: z.number().int().optional().default(0),
});
export type CreateSkinTipInput = z.infer<typeof CreateSkinTipSchema>;

export const UpdateSkinTipSchema = z.object({
  content: z.string().trim().min(1).max(36).optional(),
  skinTypes: z.array(z.enum(SKIN_TIP_SKIN_TYPE_OPTIONS)).max(4).optional(),
  seasons: z.array(SkinTipSeasonSchema).max(4).optional(),
  tags: SkinTipTagListSchema.optional(),
  status: SkinTipStatusSchema.optional(),
  sort: z.number().int().optional(),
});
export type UpdateSkinTipInput = z.infer<typeof UpdateSkinTipSchema>;

/** C 端池条目：只透出 id + content（打分/标签明细不出顾客端） */
export const HomeTipsItemSchema = z.object({
  id: z.string().min(1),
  content: z.string().min(1),
});
export type HomeTipsItem = z.infer<typeof HomeTipsItemSchema>;

export const HomeTipsResponseSchema = z.object({
  items: z.array(HomeTipsItemSchema).max(8),
});
export type HomeTipsResponse = z.infer<typeof HomeTipsResponseSchema>;
