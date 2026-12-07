import { PAID_LIKE_STATUSES, REVENUE_ORDER_SOURCES } from '@meiliclub/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * 工作台经营概览聚合（口径单源）。
 * dashboard.getOverview 与 boss agent 的 query_sales_overview 工具共用同一实现，
 * 保证「管理后台看到的数字」与「AI 助手回答的数字」永远一致。
 *
 * 指标口径（与 PRD 对齐，原 getOverview 注释保留）：
 * - 今日成交：按下单时间近似，status ∈ {PAID, SHIPPED, COMPLETED}
 * - 今日营收：排除 0 元兑换单（POINTS_REDEEM / COUPON_REDEEM）
 * - 转人工（近期）：ESCALATED 是终态，只看近 48h
 * - 采纳率（北极星）：强采纳口径，滚动近 30 日
 */
/**
 * 今日待办积压（口径单源）：工作台 getOverview 独占（2026-11-19 运营看板摘除待办，执行视图只留工作台）。
 * 转人工窗口固定近 48h；到期跟进以「任务 triggerAt ≤ 今日结束」计。
 */
export async function computeTodos(prisma: PrismaService) {
  const now = new Date();
  const since48h = new Date(now.getTime() - 48 * 3600 * 1000);
  const untilToday = endOfToday(now);

  const [toShip, pendingPayment, escalatedRecent, tasksDueToday, tasksExpired] = await Promise.all([
    // 待发货只算邮寄单：到店券单（STORE_COUPON）建单即 PAID、等员工核销，无物流语义
    prisma.order.count({ where: { status: 'PAID', fulfillType: 'MAIL' } }),
    prisma.order.count({ where: { status: 'PENDING' } }),
    prisma.conversationSession.count({
      where: { state: 'ESCALATED', lastActiveAt: { gte: since48h } },
    }),
    prisma.copilotTask.count({
      where: { surface: 'WECOM_SIDEBAR', status: 'PENDING', triggerAt: { lte: untilToday } },
    }),
    prisma.copilotTask.count({ where: { surface: 'WECOM_SIDEBAR', status: 'EXPIRED' } }),
  ]);
  return { toShip, pendingPayment, escalatedRecent, tasksDueToday, tasksExpired };
}

export async function computeOverview(prisma: PrismaService, since: Date, until: Date) {
  const now = new Date();
  const since30d = new Date(now.getTime() - 30 * 24 * 3600 * 1000);

  const paidStatuses = PAID_LIKE_STATUSES;
  // 营收口径单源（shared）：含门店收银台单（STORE），排除 0 元兑换单
  const revenueSources = REVENUE_ORDER_SOURCES;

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
    sent30d,
    adopted30d,
    totalSent,
    strategyGroups,
  ] = await Promise.all([
    // —— 经营链路（今日） ——
    prisma.conversationSession.count({ where: { createdAt: { gte: since, lt: until } } }),
    prisma.contact.count({
      where: { externalUserId: { not: null }, createdAt: { gte: since, lt: until } },
    }),
    prisma.order.count({
      where: { createdAt: { gte: since, lt: until }, status: { in: [...paidStatuses] } },
    }),
    prisma.order.aggregate({
      _sum: { totalAmountFen: true },
      where: {
        createdAt: { gte: since, lt: until },
        status: { in: [...paidStatuses] },
        source: { in: [...revenueSources] },
      },
    }),
    // —— 累计 ——
    prisma.contact.count(),
    prisma.contact.count({ where: { status: 'CONVERTED' } }),
    prisma.contact.count({ where: { externalUserId: { not: null } } }),
    prisma.order.count(),
    prisma.order.aggregate({
      _sum: { totalAmountFen: true },
      where: { status: { in: [...paidStatuses] }, source: { in: [...revenueSources] } },
    }),
    prisma.order.groupBy({
      by: ['contactId'],
      _count: { _all: true },
      where: { status: { in: [...paidStatuses] }, contactId: { not: null } },
      having: { contactId: { _count: { gte: 2 } } },
    }),
    prisma.order.groupBy({
      by: ['contactId'],
      _count: { _all: true },
      where: { status: { in: [...paidStatuses] }, contactId: { not: null } },
    }),
    // —— AI Copilot（北极星，滚动 30 日）——
    // 排除生成事件行（msgType='generated'，2026-11-02 落库）：生成不是发送，不计入以下计数
    prisma.sendEvent.count({ where: { sentAt: { gte: since30d }, msgType: { not: 'generated' } } }),
    prisma.sendEvent.count({ where: { sentAt: { gte: since30d }, adopted: true } }),
    prisma.sendEvent.count({ where: { msgType: { not: 'generated' } } }),
    prisma.sendEvent.groupBy({
      by: ['strategy'],
      _count: { _all: true },
      where: { sentAt: { gte: since30d }, adopted: true },
    }),
  ]);

  const todos = await computeTodos(prisma);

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
    todos,
    copilot: {
      sent30d,
      adopted30d,
      totalSent,
      strategyA: strategyCount('A_RATIONAL'),
      strategyB: strategyCount('B_EMOTIONAL'),
      strategyC: strategyCount('C_UPSELL'),
    },
  };
}

export function startOfToday(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfToday(now: Date): Date {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d;
}
