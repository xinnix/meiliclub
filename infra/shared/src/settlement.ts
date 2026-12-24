import { z } from 'zod';
import { OrderSourceEnum } from './enums.js';

// ============================================
// 第 2 步三方记账与对账单契约（只记账不真动账）
//
// 口径单一真理源（见 plans/2026-12-16-第2步三方记账与对账单方案.md）：
//   - 参与方：品牌（余款）/ 经销商 / 门店 / 美容师
//   - 算账基数：实付 totalAmountFen；到店券单（STORE_COUPON）改按 StoreSettlementRecord.amountFen
//   - 规则优先级：PRODUCT > CATEGORY > DEFAULT；一条规则覆盖各级比例（经销商/门店/美容师/品牌）
//   - 收款方语义决定余款方：BRAND 收款时品牌得余款（brandRateBps 不参与）；
//     STORE 收款时门店得余款（storeRateBps 不参与）；非余款方各级合计 ≤ PROFIT_SHARING_CAP_BPS
// ============================================

/** 平台参数键：同订单非余款方各级比例合计上限（bps，默认 5000 = 50%） */
export const PROFIT_SHARING_CAP_BPS_KEY = 'PROFIT_SHARING_CAP_BPS';
/** 上限默认值（50%） */
export const PROFIT_SHARING_CAP_BPS_DEFAULT = 5000;
/** 单条规则比例上限（50%） */
export const PROFIT_SHARING_RATE_MAX_BPS = 5000;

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

const ruleRateField = z.number().int().min(0).max(PROFIT_SHARING_RATE_MAX_BPS);

const ruleFields = {
  scope: ProfitSharingRuleScopeSchema,
  category: z.string().trim().min(1).optional().nullable(),
  productId: z.string().trim().min(1).optional().nullable(),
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
    category?: string | null;
    productId?: string | null;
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
    if (input.category) {
      ctx.addIssue({ code: 'custom', path: ['category'], message: 'DEFAULT 规则不应填写类目' });
    }
    if (input.productId) {
      ctx.addIssue({ code: 'custom', path: ['productId'], message: 'DEFAULT 规则不应填写商品' });
    }
  }
  if (input.scope === 'CATEGORY' && !input.category) {
    ctx.addIssue({ code: 'custom', path: ['category'], message: 'CATEGORY 规则必须填写类目' });
  }
  if (input.scope === 'CATEGORY' && input.productId) {
    ctx.addIssue({ code: 'custom', path: ['productId'], message: 'CATEGORY 规则不应填写商品' });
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
  const totalBps =
    (input.dealerRateBps ?? 0) +
    (input.storeRateBps ?? 0) +
    (input.beauticianRateBps ?? 0) +
    (input.brandRateBps ?? 0);
  if (totalBps > 10000) {
    ctx.addIssue({
      code: 'custom',
      path: ['dealerRateBps'],
      message: `本规则各级比例合计 ${totalBps} bps 不能超过 10000 bps（100%）`,
    });
  }
}

/** 新建分账规则入参 */
export const CreateProfitSharingRuleSchema = z.object(ruleFields).superRefine(refineRuleDimensions);
export type CreateProfitSharingRuleInput = z.infer<typeof CreateProfitSharingRuleSchema>;

/** 编辑分账规则入参（全量字段 + id） */
export const UpdateProfitSharingRuleSchema = z
  .object({ id: z.string().min(1), ...ruleFields })
  .superRefine(refineRuleDimensions);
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
  category: z.string().nullable(),
  productId: z.string().nullable(),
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
  status: ProfitSharingLedgerStatusSchema,
  settledAt: z.string().nullable(),
  settledBy: z.string().nullable(),
  settleNote: z.string().nullable(),
  ruleSnapshot: z.unknown().nullable(),
  recordedAt: z.string(),
  updatedAt: z.string(),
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
  effectiveEnabled: z.boolean(),
  afterSaleDays: z.number().int(),
  maxRetry: z.number().int(),
  billEnabled: z.boolean(),
  partnerClientReady: z.boolean(),
});
export type ProfitSharingEngineStatus = z.infer<typeof ProfitSharingEngineStatusSchema>;
