import { z } from 'zod';
import { OrderSourceEnum } from './enums.js';

// ============================================
// 第 2 步三方记账与对账单契约（只记账不真动账）
//
// 口径单一真理源（见 plans/2026-12-16-第2步三方记账与对账单方案.md）：
//   - 参与方：品牌（余款）/ 经销商 / 门店 / 美容师
//   - 算账基数：实付 totalAmountFen；到店券单（STORE_COUPON）改按 StoreSettlementRecord.amountFen
//   - 规则优先级：PRODUCT > CATEGORY > DEFAULT；一条规则 = 资金进入主体（payeeType）+ 其余三方比例
//   - 收款方语义决定余款方：BRAND 收款时品牌得余款（brandRateBps 恒 0 不参与）；
//     STORE 收款时门店得余款（storeRateBps 恒 0 不参与）；非余款方各级合计 ≤ PROFIT_SHARING_CAP_BPS
//   - 保存校验（规则 CRUD）与算账校验（引擎）共用 validateRuleRates，口径同源
// ============================================

/** 平台参数键：同订单非余款方各级比例合计上限（bps，默认 5000 = 50%） */
export const PROFIT_SHARING_CAP_BPS_KEY = 'PROFIT_SHARING_CAP_BPS';
/** 上限默认值（50%） */
export const PROFIT_SHARING_CAP_BPS_DEFAULT = 5000;
/** 单条规则比例上限（50%） */
export const PROFIT_SHARING_RATE_MAX_BPS = 5000;

/** 平台参数键：分账手续费率（bps，默认 60 = 0.6%，0 = 不收手续费） */
export const PROFIT_SHARING_FEE_BPS_KEY = 'PROFIT_SHARING_FEE_BPS';
/** 手续费率默认值（0.6%） */
export const PROFIT_SHARING_FEE_BPS_DEFAULT = 60;
/** 手续费率上限（100%） */
export const PROFIT_SHARING_FEE_BPS_MAX = 10000;

/**
 * 归一化分账手续费率（bps，整数 0–10000，向下取整；缺省/非法/负数回退 0）。
 * 算账引擎入参缺省 0（兼容旧调用/旧测试）；平台参数缺省值由 SERVICE 层按 DEFAULT=60 兜底。
 */
export function normalizeFeeRateBps(raw: number | string | null | undefined): number {
  if (raw == null || raw === '') return 0;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.min(Math.floor(parsed), PROFIT_SHARING_FEE_BPS_MAX);
}

/** 分账受益方（对齐 schema.prisma enum ProfitSharingBeneficiary） */
export const ProfitSharingBeneficiarySchema = z.enum(['DEALER', 'STORE', 'BRAND', 'BEAUTICIAN']);
export type ProfitSharingBeneficiary = z.infer<typeof ProfitSharingBeneficiarySchema>;

/** 订单收款方语义（对齐 schema.prisma enum ProfitSharingPayeeType） */
export const ProfitSharingPayeeTypeSchema = z.enum(['BRAND', 'STORE']);
export type ProfitSharingPayeeType = z.infer<typeof ProfitSharingPayeeTypeSchema>;

/** 规则作用范围（对齐 schema.prisma enum ProfitSharingRuleScope） */
export const ProfitSharingRuleScopeSchema = z.enum(['DEFAULT', 'CATEGORY', 'PRODUCT']);
export type ProfitSharingRuleScope = z.infer<typeof ProfitSharingRuleScopeSchema>;

/** 记账流水状态（对齐 schema.prisma enum ProfitSharingLedgerStatus） */
export const ProfitSharingLedgerStatusSchema = z.enum(['PENDING', 'SETTLED_OFFLINE', 'VOID']);
export type ProfitSharingLedgerStatus = z.infer<typeof ProfitSharingLedgerStatusSchema>;

/** 对账单状态（对齐 schema.prisma enum SettlementStatementStatus） */
export const SettlementStatementStatusSchema = z.enum(['PENDING', 'SETTLED_OFFLINE']);
export type SettlementStatementStatus = z.infer<typeof SettlementStatementStatusSchema>;

/** 规则四级比例（bps） */
export interface ProfitSharingRuleRates {
  dealerRateBps: number;
  storeRateBps: number;
  beauticianRateBps: number;
  brandRateBps: number;
}

export type ProfitSharingRuleRateField = keyof ProfitSharingRuleRates;

/** 收款方语义 → 该收款方自己的比例列（得余款方，恒为 0 / 不参与校验与计算） */
export const PROFIT_SHARING_PAYEE_OWN_FIELD: Record<
  ProfitSharingPayeeType,
  ProfitSharingRuleRateField
> = {
  BRAND: 'brandRateBps',
  STORE: 'storeRateBps',
};

/**
 * 归一化规则比例：把收款方自己那一列强制归零（得余款）。
 * 口径决定：收款方列不参与校验与计算，保存规则时强制归零（而非拒绝非 0），
 * 保证存量规则（如 BRAND 规则带历史 brandRateBps）仍可正常编辑保存、算账口径不变。
 */
export function normalizeRuleRates(
  payeeType: ProfitSharingPayeeType,
  rates: Partial<ProfitSharingRuleRates> | null | undefined,
): ProfitSharingRuleRates {
  const payee: ProfitSharingPayeeType = payeeType === 'STORE' ? 'STORE' : 'BRAND';
  const ownField = PROFIT_SHARING_PAYEE_OWN_FIELD[payee];
  const normalized: ProfitSharingRuleRates = {
    dealerRateBps: rates?.dealerRateBps ?? 0,
    storeRateBps: rates?.storeRateBps ?? 0,
    beauticianRateBps: rates?.beauticianRateBps ?? 0,
    brandRateBps: rates?.brandRateBps ?? 0,
  };
  normalized[ownField] = 0;
  return normalized;
}

/** 非余款方（实际参与分账）的比例合计：BRAND 收款 = 经销商+门店+美容师；STORE 收款 = 品牌+经销商+美容师 */
export function getReceiverRateSum(
  payeeType: ProfitSharingPayeeType,
  rates: Partial<ProfitSharingRuleRates> | null | undefined,
): number {
  const normalized = normalizeRuleRates(payeeType, rates);
  const payee: ProfitSharingPayeeType = payeeType === 'STORE' ? 'STORE' : 'BRAND';
  if (payee === 'STORE') {
    return normalized.brandRateBps + normalized.dealerRateBps + normalized.beauticianRateBps;
  }
  return normalized.dealerRateBps + normalized.storeRateBps + normalized.beauticianRateBps;
}

export interface ProfitSharingRuleRateIssue {
  code: 'INVALID_RATE' | 'CAP_EXCEEDED';
  field: ProfitSharingRuleRateField;
  message: string;
  details: Record<string, unknown>;
}

/**
 * 规则比例校验唯一真理源（规则保存校验 + 算账引擎共用）：
 *   - 收款方列（BRAND → brandRateBps / STORE → storeRateBps）不参与校验（保存时由 normalizeRuleRates 归零）；
 *   - 其余各列须为非负整数且 ≤ min(capBps, 5000)；
 *   - 非余款方各列合计 ≤ capBps（BRAND → 经销商+门店+美容师；STORE → 品牌+经销商+美容师）。
 * 返回 null 表示合法；否则返回 code / field / 清晰中文文案 / details。
 */
export function validateRuleRates(
  payeeType: ProfitSharingPayeeType,
  rates: Partial<ProfitSharingRuleRates> | null | undefined,
  capBps: number,
): ProfitSharingRuleRateIssue | null {
  const payee: ProfitSharingPayeeType = payeeType === 'STORE' ? 'STORE' : 'BRAND';
  const normalizedCap =
    Number.isFinite(capBps) && capBps >= 0
      ? Math.min(Math.floor(capBps), 10000)
      : PROFIT_SHARING_CAP_BPS_DEFAULT;
  const limit = Math.min(normalizedCap, PROFIT_SHARING_RATE_MAX_BPS);
  const ownField = PROFIT_SHARING_PAYEE_OWN_FIELD[payee];
  const columns: Array<[ProfitSharingRuleRateField, string]> = [
    ['dealerRateBps', '经销商'],
    ['storeRateBps', '门店'],
    ['beauticianRateBps', '美容师'],
    ['brandRateBps', '品牌'],
  ];
  for (const [field, label] of columns) {
    if (field === ownField) continue;
    const value = rates?.[field] ?? 0;
    if (!Number.isInteger(value) || value < 0) {
      return {
        code: 'INVALID_RATE',
        field,
        message: `${label}比例 ${value} 须为 0–${PROFIT_SHARING_RATE_MAX_BPS} 之间的整数基点`,
        details: { [field]: value },
      };
    }
    if (value > limit) {
      return {
        code: 'INVALID_RATE',
        field,
        message: `${label}比例 ${value} bps 超过上限 ${limit} bps`,
        details: { [field]: value, limitBps: limit, capBps: normalizedCap },
      };
    }
  }
  const sumBps = getReceiverRateSum(payee, rates);
  if (sumBps > normalizedCap) {
    const parts =
      payee === 'BRAND'
        ? `经销商 ${rates?.dealerRateBps ?? 0} + 门店 ${rates?.storeRateBps ?? 0} + 美容师 ${rates?.beauticianRateBps ?? 0}`
        : `品牌 ${rates?.brandRateBps ?? 0} + 经销商 ${rates?.dealerRateBps ?? 0} + 美容师 ${rates?.beauticianRateBps ?? 0}`;
    return {
      code: 'CAP_EXCEEDED',
      field: 'dealerRateBps',
      message: `${payee === 'BRAND' ? '品牌收款' : '门店收款'}规则非余款方比例合计 ${sumBps} bps（${parts}）超过上限 ${normalizedCap} bps`,
      details: {
        payeeType: payee,
        sumBps,
        capBps: normalizedCap,
        dealerRateBps: rates?.dealerRateBps ?? 0,
        storeRateBps: payee === 'BRAND' ? (rates?.storeRateBps ?? 0) : 0,
        beauticianRateBps: rates?.beauticianRateBps ?? 0,
        brandRateBps: payee === 'STORE' ? (rates?.brandRateBps ?? 0) : 0,
      },
    };
  }
  return null;
}

const ruleRateField = z.number().int().min(0).max(PROFIT_SHARING_RATE_MAX_BPS);

const ruleFields = {
  scope: ProfitSharingRuleScopeSchema,
  /** 新口径：CATEGORY 规则绑定分类 id（ProductCategory.id） */
  categoryId: z.string().trim().min(1).optional().nullable(),
  /** 兼容旧调用方：仅传类目文本时服务层按名称查找或新建分类并落到 categoryId */
  category: z.string().trim().min(1).optional().nullable(),
  productId: z.string().trim().min(1).optional().nullable(),
  /** 资金进入主体：BRAND 品牌得余款（默认）/ STORE 门店独立收款得余款 */
  payeeType: ProfitSharingPayeeTypeSchema.default('BRAND'),
  dealerRateBps: ruleRateField.default(0),
  storeRateBps: ruleRateField.default(0),
  beauticianRateBps: ruleRateField.default(0),
  brandRateBps: ruleRateField.default(0),
  enabled: z.boolean().optional(),
  effectiveFrom: z.coerce.date().optional().nullable(),
  effectiveTo: z.coerce.date().optional().nullable(),
};

function refineRuleDimensions(
  input: {
    scope: ProfitSharingRuleScope;
    categoryId?: string | null;
    category?: string | null;
    productId?: string | null;
    payeeType?: ProfitSharingPayeeType;
    dealerRateBps?: number;
    storeRateBps?: number;
    beauticianRateBps?: number;
    brandRateBps?: number;
    effectiveFrom?: Date | null;
    effectiveTo?: Date | null;
  },
  ctx: z.RefinementCtx,
): void {
  if (input.scope === 'DEFAULT') {
    if (input.category || input.categoryId) {
      ctx.addIssue({ code: 'custom', path: ['category'], message: 'DEFAULT 规则不应填写类目' });
    }
    if (input.productId) {
      ctx.addIssue({ code: 'custom', path: ['productId'], message: 'DEFAULT 规则不应填写商品' });
    }
  }
  if (input.scope === 'CATEGORY' && !input.categoryId && !input.category) {
    ctx.addIssue({ code: 'custom', path: ['category'], message: 'CATEGORY 规则必须填写类目' });
  }
  if (input.scope === 'CATEGORY' && input.productId) {
    ctx.addIssue({ code: 'custom', path: ['productId'], message: 'CATEGORY 规则不应填写商品' });
  }
  if (input.scope === 'PRODUCT' && input.categoryId) {
    ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'PRODUCT 规则不应填写类目' });
  }
  if (input.scope === 'PRODUCT' && !input.productId) {
    ctx.addIssue({ code: 'custom', path: ['productId'], message: 'PRODUCT 规则必须填写商品' });
  }
  if (input.effectiveFrom && input.effectiveTo && input.effectiveFrom > input.effectiveTo) {
    ctx.addIssue({
      code: 'custom',
      path: ['effectiveTo'],
      message: '生效截止时间不能早于起始时间',
    });
  }
  // 静态契约（动态 cap 由服务层按 PROFIT_SHARING_CAP_BPS 用 validateRuleRates 校验）：
  // 收款方列不参与，仅校验非余款方三列合计不超过硬上限 10000 bps
  const payeeType: ProfitSharingPayeeType = input.payeeType ?? 'BRAND';
  const issue = validateRuleRates(payeeType, input, 10000);
  if (issue) {
    ctx.addIssue({
      code: 'custom',
      path: [issue.field],
      message: issue.message.replace(/超过上限 10000 bps$/, '不能超过 10000 bps（100%）'),
    });
  }
}

/** 新建分账规则入参（收款方列归一化归零，得余款） */
export const CreateProfitSharingRuleSchema = z
  .object(ruleFields)
  .superRefine(refineRuleDimensions)
  .transform((v) => ({ ...v, ...normalizeRuleRates(v.payeeType, v) }));
export type CreateProfitSharingRuleInput = z.infer<typeof CreateProfitSharingRuleSchema>;

/** 编辑分账规则入参（全量字段 + id；收款方列归一化归零，得余款） */
export const UpdateProfitSharingRuleSchema = z
  .object({ id: z.string().min(1), ...ruleFields })
  .superRefine(refineRuleDimensions)
  .transform((v) => ({ ...v, ...normalizeRuleRates(v.payeeType, v) }));
export type UpdateProfitSharingRuleInput = z.infer<typeof UpdateProfitSharingRuleSchema>;

/** 启停分账规则入参 */
export const ToggleProfitSharingRuleSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean(),
});
export type ToggleProfitSharingRuleInput = z.infer<typeof ToggleProfitSharingRuleSchema>;

/** 规则列表查询入参（按维度唯一，不再按受益方筛选） */
export const ProfitSharingRuleListQuerySchema = z
  .object({
    scope: ProfitSharingRuleScopeSchema.optional(),
    enabled: z.boolean().optional(),
  })
  .optional();
export type ProfitSharingRuleListQuery = z.infer<typeof ProfitSharingRuleListQuerySchema>;

/** 规则输出 DTO（时间字段为 ISO 字符串） */
export const ProfitSharingRuleSchema = z.object({
  id: z.string(),
  scope: ProfitSharingRuleScopeSchema,
  categoryId: z.string().nullable(),
  category: z.string().nullable(),
  productId: z.string().nullable(),
  payeeType: ProfitSharingPayeeTypeSchema,
  dealerRateBps: z.number().int(),
  storeRateBps: z.number().int(),
  beauticianRateBps: z.number().int(),
  brandRateBps: z.number().int(),
  enabled: z.boolean(),
  effectiveFrom: z.string().nullable(),
  effectiveTo: z.string().nullable(),
  createdById: z.string().nullable(),
  updatedById: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProfitSharingRuleView = z.infer<typeof ProfitSharingRuleSchema>;

/** 记账流水列表查询入参 */
export const ProfitSharingLedgerListQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().max(500).optional(),
    limit: z.number().int().positive().max(500).optional(),
    recordedFrom: z.coerce.date().optional(),
    recordedTo: z.coerce.date().optional(),
    status: ProfitSharingLedgerStatusSchema.optional(),
    source: OrderSourceEnum.optional(),
    dealerExternalId: z.coerce.number().int().optional(),
    storeExternalId: z.coerce.number().int().optional(),
    beauticianExternalId: z.coerce.number().int().optional(),
    storeId: z.string().optional(),
    orderNo: z.string().optional(),
    payeeType: ProfitSharingPayeeTypeSchema.optional(),
  })
  .optional();
export type ProfitSharingLedgerListQuery = z.infer<typeof ProfitSharingLedgerListQuerySchema>;

/** 记账流水输出 DTO */
export const ProfitSharingLedgerSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  orderNo: z.string(),
  source: OrderSourceEnum,
  calcBaseFen: z.number().int(),
  /** 手续费率（bps，记账时快照；存量流水缺省视为 0） */
  feeRateBps: z.number().int().optional(),
  /** 手续费金额（分，round(calcBaseFen × feeRateBps / 10000) 四舍五入；存量流水缺省视为 0） */
  feeAmountFen: z.number().int().optional(),
  /** 可分配基数（分，calcBaseFen - feeAmountFen；存量流水缺省按 calcBaseFen） */
  distributableBaseFen: z.number().int().optional(),
  payeeType: ProfitSharingPayeeTypeSchema,
  dealerRateBps: z.number().int(),
  dealerAmountFen: z.number().int(),
  storeRateBps: z.number().int(),
  storeAmountFen: z.number().int(),
  beauticianRateBps: z.number().int(),
  beauticianAmountFen: z.number().int(),
  brandAmountFen: z.number().int(),
  dealerExternalId: z.number().int().nullable(),
  storeExternalId: z.number().int().nullable(),
  beauticianExternalId: z.number().int().nullable(),
  storeId: z.string().nullable(),
  dealerId: z.string().nullable(),
  dealerMerchantId: z.string().nullable(),
  storeMerchantId: z.string().nullable(),
  // 受益方名称（详情/导出按 externalId 关联缓存表解析；缺失时为 null；列表页暂不返回）
  dealerName: z.string().nullable().optional(),
  storeName: z.string().nullable().optional(),
  beauticianName: z.string().nullable().optional(),
  status: ProfitSharingLedgerStatusSchema,
  settledAt: z.string().nullable(),
  settledBy: z.string().nullable(),
  settleNote: z.string().nullable(),
  ruleSnapshot: z.unknown().nullable(),
  recordedAt: z.string(),
  updatedAt: z.string(),
  // 按受益方拆分的结算状态（由批次明细 + 批次状态 + 执行记录派生；VOID = ledger.status VOID）
  dealerSettleState: z.enum(['PENDING', 'IN_BATCH', 'SETTLED', 'VOID']),
  storeSettleState: z.enum(['PENDING', 'IN_BATCH', 'SETTLED', 'VOID']),
  beauticianSettleState: z.enum(['PENDING', 'IN_BATCH', 'SETTLED', 'VOID']),
  dealerBatchNo: z.string().nullable(),
  storeBatchNo: z.string().nullable(),
  beauticianBatchNo: z.string().nullable(),
});
export type ProfitSharingLedgerView = z.infer<typeof ProfitSharingLedgerSchema>;

/** 流水汇总 */
export const ProfitSharingLedgerSumsSchema = z.object({
  totalCalcBaseFen: z.number().int(),
  totalDealerAmountFen: z.number().int(),
  totalStoreAmountFen: z.number().int(),
  totalBeauticianAmountFen: z.number().int(),
  totalBrandAmountFen: z.number().int(),
  pendingCount: z.number().int(),
});
export type ProfitSharingLedgerSums = z.infer<typeof ProfitSharingLedgerSumsSchema>;

/** 生成/刷新对账单入参 */
export const GenerateSettlementStatementsSchema = z
  .object({
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
    beneficiaryType: ProfitSharingBeneficiarySchema.optional(),
  })
  .refine((input) => input.periodStart < input.periodEnd, {
    message: '对账周期结束时间必须晚于开始时间',
    path: ['periodEnd'],
  });
export type GenerateSettlementStatementsInput = z.infer<typeof GenerateSettlementStatementsSchema>;

/** 对账单列表查询入参 */
export const SettlementStatementListQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().max(500).optional(),
    limit: z.number().int().positive().max(500).optional(),
    beneficiaryType: ProfitSharingBeneficiarySchema.optional(),
    beneficiaryKey: z.string().optional(),
    status: SettlementStatementStatusSchema.optional(),
    periodStartFrom: z.coerce.date().optional(),
    periodEndTo: z.coerce.date().optional(),
  })
  .optional();
export type SettlementStatementListQuery = z.infer<typeof SettlementStatementListQuerySchema>;

/** 对账单输出 DTO */
export const SettlementStatementSchema = z.object({
  id: z.string(),
  beneficiaryType: ProfitSharingBeneficiarySchema,
  beneficiaryKey: z.string(),
  beneficiaryName: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  orderCount: z.number().int(),
  totalBaseFen: z.number().int(),
  totalAmountFen: z.number().int(),
  status: SettlementStatementStatusSchema,
  settledAt: z.string().nullable(),
  settledBy: z.string().nullable(),
  settleNote: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SettlementStatementView = z.infer<typeof SettlementStatementSchema>;

/** 线下结算登记入参（按对账单批量置已结算） */
export const SettleStatementOfflineSchema = z.object({
  statementId: z.string().min(1),
  settleNote: z.string().trim().max(500).optional().nullable(),
});
export type SettleStatementOfflineInput = z.infer<typeof SettleStatementOfflineSchema>;

// ============================================
// 第 3 步批 3A：连锁品牌真实分账引擎契约
//
// 口径（plans/2026-12-16-第3步连锁品牌真实分账引擎方案.md）：
//   - 单一开关 PROFIT_SHARING_ENABLED（默认 false）同时控制下单冻结标识与引擎执行；
//   - 开启时必须同时满足 WX_PAY_MODE=partner，否则按未开启处理；
//   - 引擎只调用连锁品牌分账 /v3/brand/profitsharing/*（申请分账账单按官方文档为 /v3/profitsharing/bills）；
//   - ProfitSharingLedger 仍是金额唯一口径，执行记录独立存表与 ledger 1:1 关联。
// ============================================

/** 平台参数键：真实分账总开关（默认 false，关闭时下单与引擎零行为变化） */
export const PROFIT_SHARING_ENABLED_KEY = 'PROFIT_SHARING_ENABLED';
/** 平台参数键：订单确认后过售后期天数（默认 7） */
export const PROFIT_SHARING_AFTERSALE_DAYS_KEY = 'PROFIT_SHARING_AFTERSALE_DAYS';
export const PROFIT_SHARING_AFTERSALE_DAYS_DEFAULT = 7;
/** 平台参数键：失败最大重试次数（默认 3） */
export const PROFIT_SHARING_MAX_RETRY_KEY = 'PROFIT_SHARING_MAX_RETRY';
export const PROFIT_SHARING_MAX_RETRY_DEFAULT = 3;
/** 平台参数键：每日分账账单任务开关（默认 false） */
export const PROFIT_SHARING_BILL_ENABLED_KEY = 'PROFIT_SHARING_BILL_ENABLED';
/** 平台参数键：自动分账执行开关（默认 false = 手动批次放行驱动；true = 旧自动扫描行为） */
export const PROFIT_SHARING_AUTO_EXECUTE_KEY = 'PROFIT_SHARING_AUTO_EXECUTE';
export const PROFIT_SHARING_AUTO_EXECUTE_DEFAULT = false;

/** 分账执行记录状态（对齐 schema.prisma enum ProfitSharingOrderStatus） */
export const ProfitSharingOrderStatusSchema = z.enum([
  'PENDING',
  'REQUESTED',
  'FINISHED',
  'FAILED',
  'UNFREEZE_REQUESTED',
  'UNFROZEN',
  'UNFREEZE_FAILED',
  'CANCELLED',
]);
export type ProfitSharingOrderStatus = z.infer<typeof ProfitSharingOrderStatusSchema>;

/** 分账回退记录状态（对齐 schema.prisma enum ProfitSharingReturnStatus） */
export const ProfitSharingReturnStatusSchema = z.enum([
  'PENDING',
  'PROCESSING',
  'SUCCESS',
  'FAILED',
  'CANCELLED',
]);
export type ProfitSharingReturnStatus = z.infer<typeof ProfitSharingReturnStatusSchema>;

/** 分账账单状态（对齐 schema.prisma enum ProfitSharingBillStatus） */
export const ProfitSharingBillStatusSchema = z.enum(['APPLIED', 'DOWNLOADED', 'CHECKED', 'FAILED']);
export type ProfitSharingBillStatus = z.infer<typeof ProfitSharingBillStatusSchema>;

/** 分账执行记录中的接收方快照（落库存业务明文 name，发请求时由 client 加密） */
export const ProfitSharingReceiverSnapshotSchema = z.object({
  type: z.string(),
  account: z.string(),
  name: z.string().nullable().optional(),
  amountFen: z.number().int(),
  description: z.string(),
  beneficiary: ProfitSharingBeneficiarySchema.optional(),
});
export type ProfitSharingReceiverSnapshot = z.infer<typeof ProfitSharingReceiverSnapshotSchema>;

/** 分账执行记录输出 DTO */
export const ProfitSharingOrderSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  orderNo: z.string(),
  outOrderNo: z.string(),
  transactionId: z.string().nullable(),
  brandMchid: z.string(),
  payeeSubMchid: z.string().nullable(),
  spMchid: z.string(),
  amountFen: z.number().int(),
  receivers: z.array(ProfitSharingReceiverSnapshotSchema),
  status: ProfitSharingOrderStatusSchema,
  completedAt: z.string().nullable(),
  lastQueriedAt: z.string().nullable(),
  retryCount: z.number().int(),
  lastErrorCode: z.string().nullable(),
  lastErrorMsg: z.string().nullable(),
  rawResponse: z.unknown().nullable(),
  recordedAt: z.string(),
});
export type ProfitSharingOrderView = z.infer<typeof ProfitSharingOrderSchema>;

/** 分账回退记录输出 DTO */
export const ProfitSharingReturnSchema = z.object({
  id: z.string(),
  outReturnNo: z.string(),
  profitSharingOrderId: z.string(),
  outOrderNo: z.string(),
  orderId: z.string(),
  receiverAccount: z.string(),
  receiverName: z.string().nullable(),
  beneficiary: ProfitSharingBeneficiarySchema.nullable(),
  amountFen: z.number().int(),
  description: z.string(),
  status: ProfitSharingReturnStatusSchema,
  returnOrderNo: z.string().nullable(),
  failReason: z.string().nullable(),
  rawResponse: z.unknown().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProfitSharingReturnView = z.infer<typeof ProfitSharingReturnSchema>;

/** 分账账单记录输出 DTO */
export const ProfitSharingBillSchema = z.object({
  id: z.string(),
  billDate: z.string(),
  billType: z.string(),
  status: ProfitSharingBillStatusSchema,
  downloadUrl: z.string().nullable(),
  sha256: z.string().nullable(),
  summary: z.unknown().nullable(),
  appliedAt: z.string().nullable(),
  downloadedAt: z.string().nullable(),
  checkedAt: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProfitSharingBillView = z.infer<typeof ProfitSharingBillSchema>;

/** 分账执行记录列表查询入参 */
export const ProfitSharingOrderListQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().max(500).optional(),
    limit: z.number().int().positive().max(500).optional(),
    status: ProfitSharingOrderStatusSchema.optional(),
    orderNo: z.string().optional(),
    outOrderNo: z.string().optional(),
    recordedFrom: z.coerce.date().optional(),
    recordedTo: z.coerce.date().optional(),
  })
  .optional();
export type ProfitSharingOrderListQuery = z.infer<typeof ProfitSharingOrderListQuerySchema>;

/** 分账回退记录列表查询入参 */
export const ProfitSharingReturnListQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().max(500).optional(),
    limit: z.number().int().positive().max(500).optional(),
    status: ProfitSharingReturnStatusSchema.optional(),
    beneficiary: ProfitSharingBeneficiarySchema.optional(),
    profitSharingOrderId: z.string().optional(),
    orderId: z.string().optional(),
    outOrderNo: z.string().optional(),
    outReturnNo: z.string().optional(),
    createdFrom: z.coerce.date().optional(),
    createdTo: z.coerce.date().optional(),
  })
  .optional();
export type ProfitSharingReturnListQuery = z.infer<typeof ProfitSharingReturnListQuerySchema>;

/** 分账账单列表查询入参 */
export const ProfitSharingBillListQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().max(500).optional(),
    limit: z.number().int().positive().max(500).optional(),
    status: ProfitSharingBillStatusSchema.optional(),
    billType: z.string().optional(),
    billDateFrom: z.string().optional(),
    billDateTo: z.string().optional(),
  })
  .optional();
export type ProfitSharingBillListQuery = z.infer<typeof ProfitSharingBillListQuerySchema>;

/** 手动查询分账单入参 */
export const QueryProfitSharingOrderSchema = z.object({ id: z.string().min(1) });
export type QueryProfitSharingOrderInput = z.infer<typeof QueryProfitSharingOrderSchema>;

/** 手动重试分账单入参 */
export const RetryProfitSharingOrderSchema = z.object({ id: z.string().min(1) });
export type RetryProfitSharingOrderInput = z.infer<typeof RetryProfitSharingOrderSchema>;

/** 手动查分账回退入参 */
export const QueryProfitSharingReturnSchema = z.object({ id: z.string().min(1) });
export type QueryProfitSharingReturnInput = z.infer<typeof QueryProfitSharingReturnSchema>;

/** 手动发起分账回退入参 */
export const CreateProfitSharingReturnSchema = z.object({
  profitSharingOrderId: z.string().min(1),
  receiverAccount: z.string().min(1),
  amountFen: z.number().int().positive(),
  description: z.string().trim().min(1).max(80).optional(),
  beneficiary: ProfitSharingBeneficiarySchema.optional().nullable(),
});
export type CreateProfitSharingReturnInput = z.infer<typeof CreateProfitSharingReturnSchema>;

/** 手动申请/核对分账账单入参（不传 billDate 默认前一日） */
export const RunProfitSharingBillCheckSchema = z
  .object({
    billDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'billDate 格式须为 YYYY-MM-DD')
      .optional(),
  })
  .optional();
export type RunProfitSharingBillCheckInput = z.infer<typeof RunProfitSharingBillCheckSchema>;

/** 引擎状态输出 DTO */
export const ProfitSharingEngineStatusSchema = z.object({
  enabled: z.boolean(),
  wxPayMode: z.string(),
  partnerMode: z.boolean(),
  /** WX_PAY_BRAND_SHARING_ENABLED：true=连锁品牌分账，false（默认）=普通服务商分账 */
  brandSharingEnabled: z.boolean(),
  effectiveEnabled: z.boolean(),
  afterSaleDays: z.number().int(),
  maxRetry: z.number().int(),
  billEnabled: z.boolean(),
  autoExecute: z.boolean(),
  partnerClientReady: z.boolean(),
});
export type ProfitSharingEngineStatus = z.infer<typeof ProfitSharingEngineStatusSchema>;

// ============================================
// 2026-12-27 手动分账批次（结算批次 + 发票 + 线下/微信放行）
// ============================================

/** 结算批次状态（对齐 schema.prisma enum ProfitSharingBatchStatus） */
export const ProfitSharingBatchStatusSchema = z.enum([
  'DRAFT',
  'INVOICED',
  'EXECUTING',
  'SETTLED',
  'PARTIAL_FAILED',
  'CANCELLED',
]);
export type ProfitSharingBatchStatus = z.infer<typeof ProfitSharingBatchStatusSchema>;

/** 结算批次结算方式（对齐 schema.prisma enum ProfitSharingBatchSettlementMethod） */
export const ProfitSharingBatchSettlementMethodSchema = z.enum(['OFFLINE', 'WX_PROFIT_SHARING']);
export type ProfitSharingBatchSettlementMethod = z.infer<
  typeof ProfitSharingBatchSettlementMethodSchema
>;

/** 批次受益方（批次只允许 DEALER/STORE/BEAUTICIAN，不含 BRAND） */
export const ProfitSharingBatchBeneficiarySchema = z.enum(['DEALER', 'STORE', 'BEAUTICIAN']);
export type ProfitSharingBatchBeneficiary = z.infer<typeof ProfitSharingBatchBeneficiarySchema>;

/** 单条流水某受益方份额的结算状态 */
export const ProfitSharingShareSettleStateSchema = z.enum([
  'PENDING',
  'IN_BATCH',
  'SETTLED',
  'VOID',
]);
export type ProfitSharingShareSettleState = z.infer<typeof ProfitSharingShareSettleStateSchema>;

/** 合法图片地址：http(s) 绝对地址或站内相对路径 */
export function isSettlementImageUrl(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (/^https?:\/\/[^\s]+$/i.test(v)) return true;
  if (/^\/[^\s]*$/.test(v)) return true;
  return false;
}

const settlementImageUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(isSettlementImageUrl, '图片地址不合法');

const settlementPeriodFields = {
  periodStart: z.coerce.date().optional().nullable(),
  periodEnd: z.coerce.date().optional().nullable(),
};

function checkSettlementPeriod(
  input: { periodStart?: Date | null; periodEnd?: Date | null },
  ctx: z.RefinementCtx,
): void {
  if (input.periodStart && input.periodEnd && input.periodStart >= input.periodEnd) {
    ctx.addIssue({
      code: 'custom',
      path: ['periodEnd'],
      message: '结算周期结束时间必须晚于开始时间',
    });
  }
}

/** 预览可入批份额入参 */
export const PreviewSettlementBatchSchema = z
  .object({
    beneficiaryType: ProfitSharingBatchBeneficiarySchema,
    beneficiaryKey: z.string().trim().min(1, '受益方标识不能为空'),
    ...settlementPeriodFields,
    keyword: z.string().trim().max(100).optional().nullable(),
  })
  .superRefine(checkSettlementPeriod);
export type PreviewSettlementBatchInput = z.infer<typeof PreviewSettlementBatchSchema>;

/** 创建结算批次入参（可选 ledgerIds 指定勾选明细） */
export const CreateSettlementBatchSchema = z
  .object({
    beneficiaryType: ProfitSharingBatchBeneficiarySchema,
    beneficiaryKey: z.string().trim().min(1, '受益方标识不能为空'),
    beneficiaryName: z.string().trim().min(1).max(100).optional().nullable(),
    ...settlementPeriodFields,
    keyword: z.string().trim().max(100).optional().nullable(),
    ledgerIds: z.array(z.string().trim().min(1)).min(1).optional(),
  })
  .superRefine(checkSettlementPeriod);
export type CreateSettlementBatchInput = z.infer<typeof CreateSettlementBatchSchema>;

/** 批次发票字段（管理端补录/修改与 staffapp 提交共用） */
export const SettlementBatchInvoiceFieldsSchema = z.object({
  invoiceNo: z.string().trim().min(1, '发票号不能为空').max(100),
  invoiceAmountFen: z.number().int().positive('发票含税金额必须大于 0'),
  invoicedAt: z.coerce.date(),
  invoiceImageUrls: z
    .array(settlementImageUrlSchema)
    .min(1, '至少上传 1 张发票图片')
    .max(5, '最多上传 5 张发票图片'),
  invoiceRemark: z.string().trim().max(500).optional().nullable(),
});
export type SettlementBatchInvoiceFields = z.infer<typeof SettlementBatchInvoiceFieldsSchema>;

/** 管理端更新批次发票入参 */
export const UpdateSettlementBatchInvoiceSchema = z.object({
  id: z.string().min(1),
  ...SettlementBatchInvoiceFieldsSchema.shape,
});
export type UpdateSettlementBatchInvoiceInput = z.infer<typeof UpdateSettlementBatchInvoiceSchema>;

/** staffapp 提交批次发票入参 */
export const SubmitSettlementBatchInvoiceSchema = SettlementBatchInvoiceFieldsSchema;
export type SubmitSettlementBatchInvoiceInput = z.infer<typeof SubmitSettlementBatchInvoiceSchema>;

/** 单批次放行入参（线下打款登记；微信分账走 releaseBatches） */
export const ReleaseSettlementBatchSchema = z.object({
  id: z.string().min(1),
  method: ProfitSharingBatchSettlementMethodSchema,
  settleNote: z.string().trim().max(500).optional().nullable(),
  voucherImageUrls: z.array(settlementImageUrlSchema).max(5).optional().nullable(),
});
export type ReleaseSettlementBatchInput = z.infer<typeof ReleaseSettlementBatchSchema>;

/** 多批次放行入参（微信真实分账多批一起放行） */
export const ReleaseSettlementBatchesSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, '至少选择一个批次'),
  method: ProfitSharingBatchSettlementMethodSchema,
  settleNote: z.string().trim().max(500).optional().nullable(),
  voucherImageUrls: z.array(settlementImageUrlSchema).max(5).optional().nullable(),
});
export type ReleaseSettlementBatchesInput = z.infer<typeof ReleaseSettlementBatchesSchema>;

/** 取消批次入参 */
export const CancelSettlementBatchSchema = z.object({
  id: z.string().min(1),
  reason: z.string().trim().max(500).optional().nullable(),
});
export type CancelSettlementBatchInput = z.infer<typeof CancelSettlementBatchSchema>;

/** 管理端批次列表查询入参 */
export const SettlementBatchListQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().max(500).optional(),
    limit: z.number().int().positive().max(500).optional(),
    status: ProfitSharingBatchStatusSchema.optional(),
    beneficiaryType: ProfitSharingBatchBeneficiarySchema.optional(),
    beneficiaryKey: z.string().optional(),
    keyword: z.string().trim().optional(),
    periodStartFrom: z.coerce.date().optional(),
    periodEndTo: z.coerce.date().optional(),
    createdFrom: z.coerce.date().optional(),
    createdTo: z.coerce.date().optional(),
  })
  .optional();
export type SettlementBatchListQuery = z.infer<typeof SettlementBatchListQuerySchema>;

/** 员工端批次列表查询入参（query string 场景 coerce） */
export const StaffSettlementBatchListQuerySchema = z
  .object({
    status: ProfitSharingBatchStatusSchema.optional(),
    beneficiaryType: ProfitSharingBatchBeneficiarySchema.optional(),
    page: z.coerce.number().int().positive().optional(),
    pageSize: z.coerce.number().int().positive().max(500).optional(),
  })
  .optional();
export type StaffSettlementBatchListQuery = z.infer<typeof StaffSettlementBatchListQuerySchema>;

/** 可入批份额预览明细 */
export const SettlementBatchCandidateItemSchema = z.object({
  ledgerId: z.string(),
  orderId: z.string(),
  orderNo: z.string(),
  source: OrderSourceEnum,
  calcBaseFen: z.number().int(),
  feeRateBps: z.number().int().optional(),
  feeAmountFen: z.number().int().optional(),
  distributableBaseFen: z.number().int().optional(),
  amountFen: z.number().int(),
  recordedAt: z.string(),
});
export type SettlementBatchCandidateItem = z.infer<typeof SettlementBatchCandidateItemSchema>;

/** 可入批份额预览结果 */
export const SettlementBatchPreviewSchema = z.object({
  beneficiaryType: ProfitSharingBatchBeneficiarySchema,
  beneficiaryKey: z.string(),
  beneficiaryName: z.string(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  orderCount: z.number().int(),
  totalAmountFen: z.number().int(),
  items: z.array(SettlementBatchCandidateItemSchema),
});
export type SettlementBatchPreview = z.infer<typeof SettlementBatchPreviewSchema>;

/** 结算批次输出 DTO */
export const ProfitSharingBatchSchema = z.object({
  id: z.string(),
  batchNo: z.string(),
  beneficiaryType: ProfitSharingBatchBeneficiarySchema,
  beneficiaryKey: z.string(),
  beneficiaryName: z.string(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  orderCount: z.number().int(),
  totalAmountFen: z.number().int(),
  status: ProfitSharingBatchStatusSchema,
  invoiceNo: z.string().nullable(),
  invoiceAmountFen: z.number().int().nullable(),
  invoicedAt: z.string().nullable(),
  invoiceImageUrls: z.array(z.string()),
  invoiceRemark: z.string().nullable(),
  invoicedById: z.string().nullable(),
  invoicedByName: z.string().nullable(),
  invoicedAtSubmit: z.string().nullable(),
  settlementMethod: ProfitSharingBatchSettlementMethodSchema.nullable(),
  settledAt: z.string().nullable(),
  settledBy: z.string().nullable(),
  settleNote: z.string().nullable(),
  voucherImageUrls: z.array(z.string()),
  createdById: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProfitSharingBatchView = z.infer<typeof ProfitSharingBatchSchema>;

/** 结算批次明细输出 DTO（含流水冗余信息） */
export const ProfitSharingBatchItemSchema = z.object({
  id: z.string(),
  batchId: z.string(),
  ledgerId: z.string(),
  beneficiaryType: ProfitSharingBatchBeneficiarySchema,
  beneficiaryKey: z.string(),
  amountFen: z.number().int(),
  createdAt: z.string(),
  removedAt: z.string().nullable(),
  orderId: z.string().nullable(),
  orderNo: z.string().nullable(),
  source: OrderSourceEnum.nullable(),
  calcBaseFen: z.number().int().nullable(),
  feeRateBps: z.number().int().optional(),
  feeAmountFen: z.number().int().optional(),
  distributableBaseFen: z.number().int().optional(),
  recordedAt: z.string().nullable(),
});
export type ProfitSharingBatchItemView = z.infer<typeof ProfitSharingBatchItemSchema>;

/** 批次详情输出 DTO */
export const ProfitSharingBatchDetailSchema = z.object({
  batch: ProfitSharingBatchSchema,
  items: z.array(ProfitSharingBatchItemSchema),
});
export type ProfitSharingBatchDetail = z.infer<typeof ProfitSharingBatchDetailSchema>;

/** 员工端批次列表汇总（待结/在批/已结） */
export const StaffSettlementBatchSummarySchema = z.object({
  pendingAmountFen: z.number().int(),
  inBatchAmountFen: z.number().int(),
  settledAmountFen: z.number().int(),
  pendingOrderCount: z.number().int(),
});
export type StaffSettlementBatchSummary = z.infer<typeof StaffSettlementBatchSummarySchema>;

/** 员工端批次列表结果 */
export const StaffSettlementBatchListResultSchema = z.object({
  list: z.array(ProfitSharingBatchSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  summary: StaffSettlementBatchSummarySchema,
});
export type StaffSettlementBatchListResult = z.infer<typeof StaffSettlementBatchListResultSchema>;

/** 员工端分账明细列表份额状态筛选（ALL 不过滤） */
export const StaffSettlementLedgerStatusFilterSchema = z.enum([
  'ALL',
  'PENDING',
  'IN_BATCH',
  'SETTLED',
]);
export type StaffSettlementLedgerStatusFilter = z.infer<
  typeof StaffSettlementLedgerStatusFilterSchema
>;

/** 员工端分账明细列表查询入参（query string 场景 coerce；缺省值由服务层兜底） */
export const StaffSettlementLedgerListQuerySchema = z
  .object({
    status: StaffSettlementLedgerStatusFilterSchema.optional(),
    page: z.coerce.number().int().positive().optional(),
    pageSize: z.coerce.number().int().positive().max(50).optional(),
  })
  .optional();
export type StaffSettlementLedgerListQuery = z.infer<typeof StaffSettlementLedgerListQuerySchema>;

/** 员工端分账明细基础 DTO（与 GET /api/staff/settlement/ledger/:id 返回一致） */
export const StaffSettlementLedgerDetailSchema = z.object({
  id: z.string(),
  orderNo: z.string(),
  source: OrderSourceEnum,
  status: ProfitSharingLedgerStatusSchema,
  calcBaseFen: z.number().int(),
  feeRateBps: z.number().int().optional(),
  feeAmountFen: z.number().int().optional(),
  distributableBaseFen: z.number().int().optional(),
  dealerRateBps: z.number().int(),
  dealerAmountFen: z.number().int(),
  storeRateBps: z.number().int(),
  storeAmountFen: z.number().int(),
  beauticianRateBps: z.number().int(),
  beauticianAmountFen: z.number().int(),
  brandAmountFen: z.number().int(),
  dealerName: z.string().nullable(),
  storeName: z.string().nullable(),
  beauticianName: z.string().nullable(),
  recordedAt: z.string(),
  settledAt: z.string().nullable(),
  settleNote: z.string().nullable(),
  viewerRole: z.enum(['DEALER', 'STORE', 'HQ', 'BEAUTICIAN']),
  viewerAmountFen: z.number().int().nullable(),
  shareSettleState: ProfitSharingShareSettleStateSchema.nullable(),
  shareBatchNo: z.string().nullable(),
});
export type StaffSettlementLedgerDetail = z.infer<typeof StaffSettlementLedgerDetailSchema>;

/** 员工端分账明细列表项（在详情字段基础上扩展批次 id 与订单状态） */
export const StaffSettlementLedgerItemSchema = StaffSettlementLedgerDetailSchema.extend({
  /** 当前查看人份额所在的有效批次 id（IN_BATCH 或已放行入批时有值） */
  shareBatchId: z.string().nullable(),
  /** 订单状态（ProfitSharingOrder.status，可空） */
  orderStatus: z.string().nullable().optional(),
});
export type StaffSettlementLedgerItem = z.infer<typeof StaffSettlementLedgerItemSchema>;

/** 员工端分账明细列表结果 */
export const StaffSettlementLedgerListResultSchema = z.object({
  list: z.array(StaffSettlementLedgerItemSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  summary: StaffSettlementBatchSummarySchema,
});
export type StaffSettlementLedgerListResult = z.infer<typeof StaffSettlementLedgerListResultSchema>;
