import { z } from 'zod';
import { router, protectedProcedure, permissionProcedure } from '../../../trpc/trpc';
import {
  computeOverview,
  endOfToday,
  startOfToday,
} from '../../agent-runtime/services/overview-agg';
import { computeCopilotAnalytics } from '../copilot-analytics-agg';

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
