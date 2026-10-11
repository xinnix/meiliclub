import { z } from 'zod';
import { PAID_LIKE_STATUSES } from '@wesale/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { computeOverview } from '../services/overview-agg';
import type { AgentToolDef } from './types';
import { clampLimit, money, resolveRange } from './format';

/**
 * 销售查询工具组。营收口径与 dashboard.getOverview 单源
 * （computeOverview / paidStatuses × revenueSources 排除 0 元兑换单）。
 */
export function createSalesTools(prisma: PrismaService): AgentToolDef[] {
  return [
    {
      name: 'query_sales_overview',
      label: '销售概览',
      description:
        '查询店铺经营概览：指定时间段（today/7d/30d/90d）的成交单数、营收、累计总量、复购率、待办（待发货/待付款/近期转人工）、AI 话术采纳率。回答「最近卖得怎么样」「今天多少单」这类整体经营问题用这个。',
      inputSchema: z.object({
        preset: z
          .enum(['today', '7d', '30d', '90d'])
          .describe('时间范围：今天 / 近7天 / 近30天 / 近90天'),
      }),
      execute: async (args) => {
        const { preset } = z.object({ preset: z.enum(['today', '7d', '30d', '90d']) }).parse(args);
        const { since, until } = resolveRange(preset);
        const overview = await computeOverview(prisma, since, until);
        return {
          range: { preset, since: since.toISOString(), until: until.toISOString() },
          ...overview,
          // 营收元字符串（fen 为口径原值）
          funnel: {
            ...overview.funnel,
            revenueYuan: (overview.funnel.revenueFen / 100).toFixed(2),
          },
          totals: {
            ...overview.totals,
            totalRevenueYuan: (overview.totals.totalRevenueFen / 100).toFixed(2),
          },
        };
      },
    },
    {
      name: 'query_revenue_trend',
      label: '营收趋势',
      description:
        '查询按日汇总的营收/订单数趋势序列（最近 7/30/90 天，本地时区按日分桶）。回答「最近一周营收走势」「这一个月单量变化」用这个。',
      inputSchema: z.object({
        days: z.union([z.literal(7), z.literal(30), z.literal(90)]).describe('趋势天数'),
        metric: z.enum(['revenue', 'orders']).describe('指标：营收（元）或订单数'),
      }),
      execute: async (args) => {
        const input = z
          .object({
            days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
            metric: z.enum(['revenue', 'orders']),
          })
          .parse(args);
        const since = new Date();
        since.setHours(0, 0, 0, 0);
        since.setDate(since.getDate() - (input.days - 1));

        // JS 分桶（不用 $queryRaw 规避时区坑）；日期键统一本地时区
        // （toISOString 是 UTC，UTC+8 晚 8 小时会把桶整体偏移一天）
        const dayKey = (d: Date) =>
          `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const paidStatuses = PAID_LIKE_STATUSES;
        const revenueSources = ['KF_SESSION', 'MINIAPP', 'ADMIN_MANUAL'] as const;
        const rows = await prisma.order.findMany({
          where: {
            createdAt: { gte: since },
            status: { in: [...paidStatuses] },
            ...(input.metric === 'revenue' ? { source: { in: [...revenueSources] } } : {}),
          },
          select: { createdAt: true, totalAmountFen: true },
        });

        const buckets = new Array(input.days).fill(0).map((_, i) => {
          const date = new Date(since);
          date.setDate(date.getDate() + i);
          return { date: dayKey(date), totalFen: 0, orders: 0 };
        });
        for (const r of rows) {
          const idx = buckets.findIndex((b) => b.date === dayKey(r.createdAt));
          if (idx >= 0) {
            buckets[idx].orders += 1;
            if (input.metric === 'revenue') buckets[idx].totalFen += r.totalAmountFen;
          }
        }

        const series = buckets.map((b) =>
          input.metric === 'revenue'
            ? { date: b.date, revenueFen: b.totalFen, revenueYuan: (b.totalFen / 100).toFixed(2) }
            : { date: b.date, orders: b.orders },
        );
        return {
          metric: input.metric,
          days: input.days,
          series,
          total:
            input.metric === 'revenue'
              ? money(buckets.reduce((s, b) => s + b.totalFen, 0))
              : buckets.reduce((s, b) => s + b.orders, 0),
        };
      },
    },
    {
      name: 'query_product_sales_rank',
      label: '商品销量排行',
      description:
        '查询指定时间段内销量/营收 Top N 商品排行（按成交件数降序，多商品合单按明细行归属各商品）。回答「哪个产品卖得最好」「卖得 top5 的商品」用这个。',
      inputSchema: z.object({
        preset: z
          .enum(['today', '7d', '30d', '90d'])
          .describe('时间范围：今天 / 近7天 / 近30天 / 近90天'),
        limit: z.number().int().optional().describe('排行条数，默认 10，最大 20'),
      }),
      execute: async (args) => {
        const input = z
          .object({
            preset: z.enum(['today', '7d', '30d', '90d']),
            limit: z.number().int().optional(),
          })
          .parse(args);
        const { since, until } = resolveRange(input.preset);
        const limit = clampLimit(input.limit);

        const paidStatuses = PAID_LIKE_STATUSES;
        const rangeWhere = {
          createdAt: { gte: since, lt: until },
          status: { in: [...paidStatuses] },
        };

        // 双源合并：新单（多商品合单）按明细行统计；存量单（无明细）按订单 productId 统计
        const [itemGroups, legacyGroups] = await Promise.all([
          prisma.orderItem.groupBy({
            by: ['productId'],
            where: { order: rangeWhere },
            _count: { _all: true },
            _sum: { totalAmountFen: true },
          }),
          prisma.order.groupBy({
            by: ['productId'],
            where: { ...rangeWhere, productId: { not: null }, items: { none: {} } },
            _count: { _all: true },
            _sum: { totalAmountFen: true },
          }),
        ]);

        const merged = new Map<string, { orderCount: number; totalFen: number }>();
        for (const g of itemGroups) {
          const cur = merged.get(g.productId) ?? { orderCount: 0, totalFen: 0 };
          cur.orderCount += g._count._all;
          cur.totalFen += g._sum.totalAmountFen ?? 0;
          merged.set(g.productId, cur);
        }
        for (const g of legacyGroups) {
          if (!g.productId) continue;
          const cur = merged.get(g.productId) ?? { orderCount: 0, totalFen: 0 };
          cur.orderCount += g._count._all;
          cur.totalFen += g._sum.totalAmountFen ?? 0;
          merged.set(g.productId, cur);
        }

        const ranked = [...merged.entries()]
          .sort((a, b) => b[1].orderCount - a[1].orderCount)
          .slice(0, limit);

        const productIds = ranked.map(([id]) => id);
        const products = await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, category: true, priceFen: true },
        });
        const nameOf = (id: string) => products.find((p) => p.id === id)?.name ?? '（已下架/删除）';
        const categoryOf = (id: string) => products.find((p) => p.id === id)?.category ?? null;

        return {
          range: input.preset,
          items: ranked.map(([productId, agg], i) => ({
            rank: i + 1,
            productId,
            productName: nameOf(productId),
            category: categoryOf(productId),
            orderCount: agg.orderCount,
            revenue: money(agg.totalFen),
          })),
        };
      },
    },
  ];
}
