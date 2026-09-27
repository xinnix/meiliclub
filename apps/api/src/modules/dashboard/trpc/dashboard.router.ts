import { z } from 'zod';
import { router, protectedProcedure } from '../../../trpc/trpc';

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
 * 指标口径（与 PRD 对齐）：
 * - 今日成交：按下单时间近似（无独立支付时间字段），status ∈ {PAID, COMPLETED}
 * - 今日营收：排除 0 元兑换单（POINTS_REDEEM / COUPON_REDEEM）
 * - 新增好友：无专门加好友时间字段，以归因建立 Contact 的 createdAt 近似
 * - 转人工（近期）：ESCALATED 是终态不回转，全量统计会累计噪音，只看近 48h
 * - 采纳率（北极星）：强采纳口径（sendChatMessage 成功上报），复制=弱采纳不计入分子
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
    const since48h = new Date(now.getTime() - 48 * 3600 * 1000);
    const since30d = new Date(now.getTime() - 30 * 24 * 3600 * 1000);

    const paidStatuses = ['PAID', 'COMPLETED'] as const;
    const revenueSources = ['KF_SESSION', 'MINIAPP', 'ADMIN_MANUAL'] as const;

    const [
      newSessions,
      newFriends,
      paidOrders,
      revenueAgg,
      totalContacts,
      convertedContacts,
      friendsTotal,
      totalOrders,
      totalRevenueAgg,
      repurchaseGroups,
      paidCustomerGroups,
      toShip,
      pendingPayment,
      escalatedRecent,
      tasksDueToday,
      tasksExpired,
      sent30d,
      adopted30d,
      totalSent,
      strategyGroups,
    ] = await Promise.all([
      // —— 经营链路（今日） ——
      ctx.prisma.conversationSession.count({ where: { createdAt: { gte: since, lt: until } } }),
      ctx.prisma.contact.count({
        where: { externalUserId: { not: null }, createdAt: { gte: since, lt: until } },
      }),
      ctx.prisma.order.count({
        where: { createdAt: { gte: since, lt: until }, status: { in: [...paidStatuses] } },
      }),
      ctx.prisma.order.aggregate({
        _sum: { totalAmountFen: true },
        where: {
          createdAt: { gte: since, lt: until },
          status: { in: [...paidStatuses] },
          source: { in: [...revenueSources] },
        },
      }),
      // —— 累计 ——
      ctx.prisma.contact.count(),
      ctx.prisma.contact.count({ where: { status: 'CONVERTED' } }),
      ctx.prisma.contact.count({ where: { externalUserId: { not: null } } }),
      ctx.prisma.order.count(),
      ctx.prisma.order.aggregate({
        _sum: { totalAmountFen: true },
        where: { status: { in: [...paidStatuses] }, source: { in: [...revenueSources] } },
      }),
      ctx.prisma.order.groupBy({
        by: ['contactId'],
        _count: { _all: true },
        where: { status: { in: [...paidStatuses] }, contactId: { not: null } },
        having: { contactId: { _count: { gte: 2 } } },
      }),
      ctx.prisma.order.groupBy({
        by: ['contactId'],
        _count: { _all: true },
        where: { status: { in: [...paidStatuses] }, contactId: { not: null } },
      }),
      // —— 今日待办 ——
      ctx.prisma.order.count({ where: { status: 'PAID' } }),
      ctx.prisma.order.count({ where: { status: 'PENDING' } }),
      ctx.prisma.conversationSession.count({
        where: { state: 'ESCALATED', lastActiveAt: { gte: since48h } },
      }),
      ctx.prisma.copilotTask.count({ where: { status: 'PENDING', triggerAt: { lte: until } } }),
      ctx.prisma.copilotTask.count({ where: { status: 'EXPIRED' } }),
      // —— AI Copilot（北极星，滚动 30 日） ——
      ctx.prisma.sendEvent.count({ where: { sentAt: { gte: since30d } } }),
      ctx.prisma.sendEvent.count({ where: { sentAt: { gte: since30d }, adopted: true } }),
      ctx.prisma.sendEvent.count(),
      ctx.prisma.sendEvent.groupBy({
        by: ['strategy'],
        _count: { _all: true },
        where: { sentAt: { gte: since30d }, adopted: true },
      }),
    ]);

    const strategyCount = (s: string) =>
      strategyGroups.find(
        (g: { strategy: string | null; _count: { _all: number } }) => g.strategy === s,
      )?._count._all ?? 0;

    return {
      funnel: {
        newSessions,
        newFriends,
        paidOrders,
        revenueFen: revenueAgg._sum.totalAmountFen ?? 0,
      },
      totals: {
        contacts: totalContacts,
        convertedContacts,
        friendsTotal,
        totalOrders,
        totalRevenueFen: totalRevenueAgg._sum.totalAmountFen ?? 0,
        repurchaseDone: repurchaseGroups.length,
        repurchaseTotal: paidCustomerGroups.length,
      },
      todos: { toShip, pendingPayment, escalatedRecent, tasksDueToday, tasksExpired },
      copilot: {
        sent30d,
        adopted30d,
        totalSent,
        strategyA: strategyCount('A_RATIONAL'),
        strategyB: strategyCount('B_EMOTIONAL'),
        strategyC: strategyCount('C_UPSELL'),
      },
    };
  }),
});

function startOfToday(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfToday(now: Date): Date {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d;
}
