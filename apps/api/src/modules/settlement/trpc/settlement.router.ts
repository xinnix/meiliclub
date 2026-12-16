import { z } from 'zod';
import {
  CreateProfitSharingRuleSchema,
  GenerateSettlementStatementsSchema,
  ProfitSharingLedgerListQuerySchema,
  ProfitSharingRuleListQuerySchema,
  SettleStatementOfflineSchema,
  SettlementStatementListQuerySchema,
  ToggleProfitSharingRuleSchema,
  UpdateProfitSharingRuleSchema,
} from '@meiliclub/shared';
import { permissionProcedure, router, getSettlementService } from '../../../trpc/trpc';

const idSchema = z.object({ id: z.string().min(1) });

/**
 * 分账管理（admin tRPC /settlement）：
 * - 规则 CRUD/启停
 * - 记账流水列表（筛选 + 汇总）/详情/CSV 数据
 * - 对账单生成刷新/列表/明细/线下结算/CSV 数据
 * - 历史已完单补记
 * 只记账不真动账：本路由不调用任何微信分账 API。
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
});
