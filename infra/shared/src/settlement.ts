import { z } from 'zod';
import { OrderSourceEnum } from './enums.js';

// ============================================
// 第 2 步三方记账与对账单契约（只记账不真动账）
//
// 口径单一真理源（见 plans/2026-12-16-第2步三方记账与对账单方案.md）：
//   - 参与方：品牌（余款）/ 经销商 / 门店（美容师暂不分账）
//   - 算账基数：实付 totalAmountFen；到店券单（STORE_COUPON）改按 StoreSettlementRecord.amountFen
//   - 规则优先级：PRODUCT > CATEGORY > DEFAULT；同维度两受益方合计 ≤ PROFIT_SHARING_CAP_BPS
//   - 品牌份额 = 基数 - 经销商 - 门店（不单独配置比例）
// ============================================

/** 平台参数键：同订单两受益方比例合计上限（bps，默认 5000 = 50%） */
export const PROFIT_SHARING_CAP_BPS_KEY = 'PROFIT_SHARING_CAP_BPS';
/** 上限默认值（50%） */
export const PROFIT_SHARING_CAP_BPS_DEFAULT = 5000;
/** 单条规则比例上限（50%） */
export const PROFIT_SHARING_RATE_MAX_BPS = 5000;

/** 分账受益方（对齐 schema.prisma enum ProfitSharingBeneficiary） */
export const ProfitSharingBeneficiarySchema = z.enum(['DEALER', 'STORE']);
export type ProfitSharingBeneficiary = z.infer<typeof ProfitSharingBeneficiarySchema>;

/** 规则作用范围（对齐 schema.prisma enum ProfitSharingRuleScope） */
export const ProfitSharingRuleScopeSchema = z.enum(['DEFAULT', 'CATEGORY', 'PRODUCT']);
export type ProfitSharingRuleScope = z.infer<typeof ProfitSharingRuleScopeSchema>;

/** 记账流水状态（对齐 schema.prisma enum ProfitSharingLedgerStatus） */
export const ProfitSharingLedgerStatusSchema = z.enum(['PENDING', 'SETTLED_OFFLINE', 'VOID']);
export type ProfitSharingLedgerStatus = z.infer<typeof ProfitSharingLedgerStatusSchema>;

/** 对账单状态（对齐 schema.prisma enum SettlementStatementStatus） */
export const SettlementStatementStatusSchema = z.enum(['PENDING', 'SETTLED_OFFLINE']);
export type SettlementStatementStatus = z.infer<typeof SettlementStatementStatusSchema>;

const ruleFields = {
  beneficiary: ProfitSharingBeneficiarySchema,
  scope: ProfitSharingRuleScopeSchema,
  category: z.string().trim().min(1).optional().nullable(),
  productId: z.string().trim().min(1).optional().nullable(),
  rateBps: z.number().int().min(0).max(PROFIT_SHARING_RATE_MAX_BPS),
  enabled: z.boolean().optional(),
  effectiveFrom: z.coerce.date().optional().nullable(),
  effectiveTo: z.coerce.date().optional().nullable(),
};

function refineRuleDimensions(
  input: {
    scope: ProfitSharingRuleScope;
    category?: string | null;
    productId?: string | null;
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

/** 规则列表查询入参 */
export const ProfitSharingRuleListQuerySchema = z
  .object({
    beneficiary: ProfitSharingBeneficiarySchema.optional(),
    scope: ProfitSharingRuleScopeSchema.optional(),
    enabled: z.boolean().optional(),
  })
  .optional();
export type ProfitSharingRuleListQuery = z.infer<typeof ProfitSharingRuleListQuerySchema>;

/** 规则输出 DTO（时间字段为 ISO 字符串） */
export const ProfitSharingRuleSchema = z.object({
  id: z.string(),
  beneficiary: ProfitSharingBeneficiarySchema,
  scope: ProfitSharingRuleScopeSchema,
  category: z.string().nullable(),
  productId: z.string().nullable(),
  rateBps: z.number().int(),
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
    storeId: z.string().optional(),
    orderNo: z.string().optional(),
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
  dealerRateBps: z.number().int(),
  dealerAmountFen: z.number().int(),
  storeRateBps: z.number().int(),
  storeAmountFen: z.number().int(),
  brandAmountFen: z.number().int(),
  dealerExternalId: z.number().int().nullable(),
  storeExternalId: z.number().int().nullable(),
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
