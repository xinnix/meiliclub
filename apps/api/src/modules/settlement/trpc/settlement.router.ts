import { z } from 'zod';
import {
  CancelSettlementBatchSchema,
  CreateProfitSharingReturnSchema,
  CreateProfitSharingRuleSchema,
  CreateSettlementBatchSchema,
  GenerateSettlementStatementsSchema,
  PreviewSettlementBatchSchema,
  ReleaseSettlementBatchSchema,
  ReleaseSettlementBatchesSchema,
  SettlementBatchListQuerySchema,
  UpdateSettlementBatchInvoiceSchema,
  ProfitSharingBillListQuerySchema,
  ProfitSharingLedgerListQuerySchema,
  ProfitSharingOrderListQuerySchema,
  ProfitSharingReturnListQuerySchema,
  ProfitSharingRuleListQuerySchema,
  QueryProfitSharingOrderSchema,
  QueryProfitSharingReturnSchema,
  RetryProfitSharingOrderSchema,
  RunProfitSharingBillCheckSchema,
  SettleStatementOfflineSchema,
  SettlementStatementListQuerySchema,
  ToggleProfitSharingRuleSchema,
  UpdateProfitSharingRuleSchema,
} from '@meiliclub/shared';
import {
  permissionProcedure,
  router,
  getSettlementService,
  getProfitSharingExecutionService,
  getProfitSharingBatchService,
} from '../../../trpc/trpc';

const idSchema = z.object({ id: z.string().min(1) });

/**
 * 分账管理（admin tRPC /settlement）：
 * - 规则 CRUD/启停
 * - 记账流水列表（筛选 + 汇总）/详情/CSV 数据
 * - 对账单生成刷新/列表/明细/线下结算/CSV 数据
 * - 历史已完单补记
 * - 第 3 步批 3A：连锁品牌真实分账执行引擎（开关关闭时引擎空跑，零外呼）
 */
export const settlementRouter = router({
  getCap: permissionProcedure('settlement', 'read').query(() => ({
    capBps: getSettlementService().getCapBps(),
  })),

  // —— 规则 ——
  listRules: permissionProcedure('settlement', 'read')
    .input(ProfitSharingRuleListQuerySchema)
    .query(({ input }) => getSettlementService().listRules(input)),

  createRule: permissionProcedure('settlement', 'manage')
    .input(CreateProfitSharingRuleSchema)
    .mutation(({ ctx, input }) => getSettlementService().createRule(input, ctx.user?.id)),

  updateRule: permissionProcedure('settlement', 'manage')
    .input(UpdateProfitSharingRuleSchema)
    .mutation(({ ctx, input }) => getSettlementService().updateRule(input, ctx.user?.id)),

  toggleRule: permissionProcedure('settlement', 'manage')
    .input(ToggleProfitSharingRuleSchema)
    .mutation(({ input }) => getSettlementService().toggleRule(input)),

  // —— 流水 ——
  listLedgers: permissionProcedure('settlement', 'read')
    .input(ProfitSharingLedgerListQuerySchema)
    .query(({ input }) => getSettlementService().listLedgers(input)),

  getLedger: permissionProcedure('settlement', 'read')
    .input(idSchema)
    .query(({ input }) => getSettlementService().getLedger(input.id)),

  exportLedgers: permissionProcedure('settlement', 'read')
    .input(ProfitSharingLedgerListQuerySchema)
    .query(({ input }) => getSettlementService().exportLedgers(input)),

  // —— 对账单 ——
  generateStatements: permissionProcedure('settlement', 'manage')
    .input(GenerateSettlementStatementsSchema)
    .mutation(({ input }) => getSettlementService().generateStatements(input)),

  listStatements: permissionProcedure('settlement', 'read')
    .input(SettlementStatementListQuerySchema)
    .query(({ input }) => getSettlementService().listStatements(input)),

  getStatementDetail: permissionProcedure('settlement', 'read')
    .input(idSchema)
    .query(({ input }) => getSettlementService().getStatementDetail(input.id)),

  settleStatement: permissionProcedure('settlement', 'manage')
    .input(SettleStatementOfflineSchema)
    .mutation(({ ctx, input }) =>
      getSettlementService().settleStatementOffline(input, ctx.user?.id),
    ),

  exportStatements: permissionProcedure('settlement', 'read')
    .input(SettlementStatementListQuerySchema)
    .query(({ input }) => getSettlementService().exportStatements(input)),

  // —— 补记 ——
  backfillCompletedOrders: permissionProcedure('settlement', 'manage').mutation(() =>
    getSettlementService().backfillCompletedOrders(),
  ),

  // ============================================
  // 第 3 步批 3A：连锁品牌真实分账执行引擎
  // 权限沿用 settlement:read / settlement:manage；开关关闭时引擎空跑（零外呼）
  // ============================================
  getProfitSharingEngineStatus: permissionProcedure('settlement', 'read').query(() =>
    getProfitSharingExecutionService().getEngineStatus(),
  ),

  listProfitSharingOrders: permissionProcedure('settlement', 'read')
    .input(ProfitSharingOrderListQuerySchema)
    .query(({ input }) => getProfitSharingExecutionService().listOrders(input)),

  getProfitSharingOrder: permissionProcedure('settlement', 'read')
    .input(QueryProfitSharingOrderSchema)
    .query(({ input }) => getProfitSharingExecutionService().getOrderById(input.id)),

  runProfitSharingScan: permissionProcedure('settlement', 'manage').mutation(() =>
    getProfitSharingExecutionService().runScan(new Date()),
  ),

  queryProfitSharingOrder: permissionProcedure('settlement', 'manage')
    .input(QueryProfitSharingOrderSchema)
    .mutation(({ input }) => getProfitSharingExecutionService().queryOrderById(input.id)),

  retryProfitSharingOrder: permissionProcedure('settlement', 'manage')
    .input(RetryProfitSharingOrderSchema)
    .mutation(({ input }) => getProfitSharingExecutionService().retryOrderById(input.id)),

  listProfitSharingReturns: permissionProcedure('settlement', 'read')
    .input(ProfitSharingReturnListQuerySchema)
    .query(({ input }) => getProfitSharingExecutionService().listReturns(input)),

  createProfitSharingReturn: permissionProcedure('settlement', 'manage')
    .input(CreateProfitSharingReturnSchema)
    .mutation(({ input }) => getProfitSharingExecutionService().createManualReturn(input)),

  queryProfitSharingReturn: permissionProcedure('settlement', 'manage')
    .input(QueryProfitSharingReturnSchema)
    .mutation(({ input }) => getProfitSharingExecutionService().queryReturnById(input.id)),

  listProfitSharingBills: permissionProcedure('settlement', 'read')
    .input(ProfitSharingBillListQuerySchema)
    .query(({ input }) => getProfitSharingExecutionService().listBills(input)),

  runProfitSharingBillCheck: permissionProcedure('settlement', 'manage')
    .input(RunProfitSharingBillCheckSchema)
    .mutation(({ input }) =>
      getProfitSharingExecutionService().runBillCheck(input?.billDate, new Date()),
    ),

  // ============================================
  // 2026-12-27 手动分账批次（结算批次 + 发票 + 线下/微信放行）
  // ============================================
  previewSettlementBatchCandidates: permissionProcedure('settlement', 'read')
    .input(PreviewSettlementBatchSchema)
    .query(({ input }) => getProfitSharingBatchService().previewBatchCandidates(input)),

  createSettlementBatch: permissionProcedure('settlement', 'manage')
    .input(CreateSettlementBatchSchema)
    .mutation(({ ctx, input }) =>
      getProfitSharingBatchService().createBatch(input, {
        id: ctx.user?.id ?? null,
        name: ctx.user?.username ?? ctx.user?.email ?? null,
      }),
    ),

  listSettlementBatches: permissionProcedure('settlement', 'read')
    .input(SettlementBatchListQuerySchema)
    .query(({ input }) => getProfitSharingBatchService().listBatches(input)),

  getSettlementBatch: permissionProcedure('settlement', 'read')
    .input(idSchema)
    .query(({ input }) => getProfitSharingBatchService().getBatch(input.id)),

  updateSettlementBatchInvoice: permissionProcedure('settlement', 'manage')
    .input(UpdateSettlementBatchInvoiceSchema)
    .mutation(({ ctx, input }) =>
      getProfitSharingBatchService().updateBatchInvoice(input, {
        id: ctx.user?.id ?? null,
        name: ctx.user?.username ?? ctx.user?.email ?? null,
      }),
    ),

  releaseSettlementBatch: permissionProcedure('settlement', 'manage')
    .input(ReleaseSettlementBatchSchema)
    .mutation(({ ctx, input }) =>
      getProfitSharingBatchService().releaseBatch(input, {
        id: ctx.user?.id ?? null,
        name: ctx.user?.username ?? ctx.user?.email ?? null,
      }),
    ),

  releaseSettlementBatches: permissionProcedure('settlement', 'manage')
    .input(ReleaseSettlementBatchesSchema)
    .mutation(({ ctx, input }) =>
      getProfitSharingBatchService().releaseBatches(input, {
        id: ctx.user?.id ?? null,
        name: ctx.user?.username ?? ctx.user?.email ?? null,
      }),
    ),

  cancelSettlementBatch: permissionProcedure('settlement', 'manage')
    .input(CancelSettlementBatchSchema)
    .mutation(({ ctx, input }) =>
      getProfitSharingBatchService().cancelBatch(input, {
        id: ctx.user?.id ?? null,
        name: ctx.user?.username ?? ctx.user?.email ?? null,
      }),
    ),

  exportSettlementBatches: permissionProcedure('settlement', 'read')
    .input(SettlementBatchListQuerySchema)
    .query(({ input }) => getProfitSharingBatchService().exportBatches(input)),
});
