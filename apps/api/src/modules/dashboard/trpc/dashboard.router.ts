import { z } from 'zod';
import {
  router,
  protectedProcedure,
  permissionProcedure,
  getSettingsService,
} from '../../../trpc/trpc';
import {
  computeOverview,
  computeTodos,
  endOfToday,
  startOfToday,
} from '../../agent-runtime/services/overview-agg';
import { computeInsightBoard } from '../../agent-runtime/services/insight-agg';
import { computeCopilotAnalytics } from '../copilot-analytics-agg';
import { computeLlmUsageOverview } from '../../llm-trace/llm-usage-agg';

/**
 * 工作台聚合端点（admin 首页）。
 *
 * 只返回聚合数字，不含任何明细 PII，因此挂 protectedProcedure（登录即可）；
 * 明细（最近订单等）由前端继续走自带权限检查的 order.getMany。
 *
 * 时间口径：
 * - 前端传本地时区的今日边界（商家浏览器 ≈ UTC+8，规避服务器容器 TZ 差异）；
 *   不传则后端用服务器当日。
 * - 采纳率固定滚动近 30 日（跨时区不敏感）。
 *
 * 聚合实现抽在 agent-runtime/services/overview-agg.ts（computeOverview），
 * 与 boss agent 的 query_sales_overview 工具共用，保证口径单源。
 */
const overviewInputSchema = z
  .object({
    since: z.string().datetime().optional(),
    until: z.string().datetime().optional(),
  })
  .optional();

export const dashboardRouter = router({
  getOverview: protectedProcedure.input(overviewInputSchema).query(async ({ ctx, input }) => {
    const now = new Date();
    const since = input?.since ? new Date(input.since) : startOfToday(now);
    const until = input?.until ? new Date(input.until) : endOfToday(now);
    return computeOverview(ctx.prisma, since, until);
  }),

  /**
   * 采纳率报表（北极星，admin「采纳率报表」页）。
   * 来源分层口径（话术北极星 / 总体 / 卡片只看量），详见 copilot-analytics-agg.ts 头注释。
   * 按销售细分含员工维度数据，挂独立权限点（对齐 llmusage 先例），不给无权限者看。
   */
  getCopilotAnalytics: permissionProcedure('copilot', 'read')
    .input(
      z.object({
        days: z.union([z.literal(7), z.literal(14), z.literal(30)]).default(30),
      }),
    )
    .query(({ ctx, input }) => computeCopilotAnalytics(ctx.prisma, input.days)),

  /**
   * 经营看板（老板视角：只看商业结果）。
   * 聚合实现单源在 insight-agg.ts（computeInsightBoard），
   * 与 boss agent 的营收趋势/商品排行工具共用，保证口径一致。
   * 营收口径 = PAID_LIKE × REVENUE_ORDER_SOURCES（含门店 STORE 单，排除 0 元兑换单）；
   * 公域 GMV（ExternalOrder 已核销）独立字段不并入私域曲线（防双计）。
   */
  getInsightBoard: permissionProcedure('insight', 'read')
    .input(
      z.object({
        days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
        storeId: z.string().optional(),
      }),
    )
    .query(({ ctx, input }) => {
      // until 提到「今日结束」（排他边界）：dayRangeUtc8 左闭右开分桶才能覆盖今天
      const until = endOfToday(new Date());
      const since = new Date(until.getTime() - (input?.days ?? 30) * 86_400_000);
      return computeInsightBoard(ctx.prisma, since, until, {
        storeId: input?.storeId || undefined,
      });
    }),

  /**
   * 运营看板（运营视角：AI 接待效率与成本，用于调策略）。
   * - 北极星采纳率：复用 computeCopilotAnalytics（固定 30 日，与工作台/报表同源）
   * - AI 用量成本：复用 computeLlmUsageOverview（含价格核算，与 /llm-usage 同源）
   * - 执行审计：近 24h AgentRun 状态分布 + 最近失败 5 条（error 截断防泄漏超长栈）
   * - 待办积压：复用 computeTodos（与工作台 getOverview 单源）
   * opsboard:read 持有者可见 LLM 成本（无需 llmusage:read）——设计如此，角色说明写明。
   */
  getOpsBoard: permissionProcedure('opsboard', 'read')
    .input(
      z.object({
        days: z.union([z.literal(7), z.literal(14), z.literal(30)]).default(7),
      }),
    )
    .query(async ({ ctx, input }) => {
      const days = (input?.days ?? 7) as 7 | 14 | 30;
      const since24h = new Date(Date.now() - 24 * 3_600_000);

      const [copilot, llm, runStatusGroups, recentFailed, todos] = await Promise.all([
        computeCopilotAnalytics(ctx.prisma, 30),
        computeLlmUsageOverview(ctx.prisma, getSettingsService(), days),
        ctx.prisma.agentRun.groupBy({
          by: ['status'],
          _count: { _all: true },
          where: { startedAt: { gte: since24h } },
        }),
        ctx.prisma.agentRun.findMany({
          where: { status: 'FAILED', startedAt: { gte: since24h } },
          orderBy: { startedAt: 'desc' },
          take: 5,
          select: { id: true, action: true, startedAt: true, error: true },
        }),
        computeTodos(ctx.prisma),
      ]);

      const runStatus = { RUNNING: 0, SUCCEEDED: 0, FAILED: 0 };
      for (const g of runStatusGroups) runStatus[g.status] = g._count._all;

      return {
        copilot,
        llm,
        runs: {
          last24h: runStatus,
          recentFailed: recentFailed.map((r) => ({
            id: r.id,
            action: r.action,
            startedAt: r.startedAt,
            error: r.error ? r.error.slice(0, 200) : null,
          })),
        },
        todos,
      };
    }),

  /** 推荐话术最近发送流水（话术快照 + 采纳标记，供 admin 复盘） */
  listSendEvents: permissionProcedure('copilot', 'read')
    .input(
      z
        .object({
          page: z.number().int().positive().optional(),
          pageSize: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.pageSize ?? 50;
      const [items, total] = await Promise.all([
        ctx.prisma.sendEvent.findMany({
          orderBy: { sentAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            source: true,
            strategy: true,
            msgType: true,
            adopted: true,
            contentSnapshot: true,
            memberUserId: true,
            sentAt: true,
          },
        }),
        ctx.prisma.sendEvent.count(),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),
});
