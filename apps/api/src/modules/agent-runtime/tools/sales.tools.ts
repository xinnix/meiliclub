import { z } from 'zod';
import { PAID_LIKE_STATUSES } from '@wesale/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { computeOverview } from '../services/overview-agg';
import type { AgentToolDef } from './types';
import {
  buildDayBuckets,
  clampLimit,
  isIsoDate,
  localDayKey,
  money,
  resolveTimeRange,
  type TimeRangeInput,
} from './format';

const PRESET_ENUM = z.enum(['today', '7d', '30d', '90d']);

/**
 * 时间参数（两个工具共用）：preset 与 startDate/endDate 二选一。
 *
 * 刻意**不**用 zod union 的 discriminatedUnion —— 该 schema 会经
 * z.toJSONSchema() 派生成 OpenAI tools 规格，嵌套 union 会让模型困惑。
 * 改用「三个平铺可选字段 + 运行时收敛」，模型只需填其一，容错更高。
 */
const timeParams = {
  preset: PRESET_ENUM.optional().describe(
    '预设时间范围：today 今天 / 7d 近7天 / 30d 近30天 / 90d 近90天。与 startDate/endDate 二选一',
  ),
  startDate: z
    .string()
    .optional()
    .describe(
      '自定义起始日期 YYYY-MM-DD（含当日）。与 endDate 配对使用，如「6月1日」填 2026-06-01',
    ),
  endDate: z
    .string()
    .optional()
    .describe('自定义结束日期 YYYY-MM-DD（含当日）。如「上个月」要自己换算成具体日期'),
};

/**
 * 把平铺参数收敛成 TimeRangeInput：
 * - 给了 startDate+endDate → 自定义区间（优先）
 * - 只给了 preset → 预设
 * - 都没给 → 默认 7d（老板问「卖得怎么样」通常指近期）
 * - 只给了一个日期 → 明确报错让模型自纠（比静默兜底更利于收敛）
 */
export function normalizeTimeInput(raw: unknown): TimeRangeInput {
  const input = z
    .object({
      preset: PRESET_ENUM.optional(),
      startDate: z.string().optional(),
      endDate: z.string().optional(),
    })
    .parse(raw ?? {});

  const hasStart = Boolean(input.startDate?.trim());
  const hasEnd = Boolean(input.endDate?.trim());

  if (hasStart || hasEnd) {
    if (!hasStart || !hasEnd) {
      throw new Error('自定义区间需同时提供 startDate 与 endDate（格式 YYYY-MM-DD）');
    }
    const startDate = input.startDate!.trim();
    const endDate = input.endDate!.trim();
    if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
      throw new Error(`日期需为 YYYY-MM-DD 且真实存在，收到: ${startDate} ~ ${endDate}`);
    }
    return { startDate, endDate };
  }

  return { preset: input.preset ?? '7d' };
}

/**
 * 销售查询工具组。营收口径与 dashboard.getOverview 单源
 * （computeOverview / paidStatuses × revenueSources 排除 0 元兑换单）。
 *
 * 时间能力：预设（today/7d/30d/90d）+ **自定义任意区间**（跨月/指定月份）。
 * 「本月」「上个月」「6 月 1 日到 6 月 30 日」这类问题由模型换算成具体日期后传入，
 * 日期合法性、时区边界、跨度护栏在服务端校验。
 */
export function createSalesTools(prisma: PrismaService): AgentToolDef[] {
  return [
    {
      name: 'query_sales_overview',
      label: '销售概览',
      description:
        '查询店铺经营概览：成交单数、营收、累计总量、复购率、待办（待发货/待付款/近期转人工）、AI 话术采纳率。' +
        '时间用 preset（today/7d/30d/90d）或 startDate+endDate 自定义（跨月、指定月份用它）。' +
        '回答「最近卖得怎么样」「今天多少单」「上个月赚了多少」这类整体经营问题用这个。',
      inputSchema: z.object({
        ...timeParams,
      }),
      execute: async (args) => {
        const timeInput = normalizeTimeInput(args);
        const { since, until, label, expression } = resolveTimeRange(timeInput);
        const overview = await computeOverview(prisma, since, until);
        return {
          range: { expression, label, since: since.toISOString(), until: until.toISOString() },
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
        '查询按自然日汇总的营收/订单数趋势序列（本地时区按日分桶）。' +
        '时间用 preset（today/7d/30d/90d）或 startDate+endDate 自定义。' +
        '回答「最近一周营收走势」「上个月单量变化」「6 月每天卖多少」用这个。',
      inputSchema: z.object({
        ...timeParams,
        metric: z.enum(['revenue', 'orders']).describe('指标：营收（元）或订单数'),
      }),
      execute: async (args) => {
        const raw = z
          .object({
            preset: PRESET_ENUM.optional(),
            startDate: z.string().optional(),
            endDate: z.string().optional(),
            metric: z.enum(['revenue', 'orders']),
          })
          .parse(args ?? {});
        const timeInput = normalizeTimeInput(raw);
        const { since, until, label, expression } = resolveTimeRange(timeInput);

        const dayKey = localDayKey;
        const paidStatuses = PAID_LIKE_STATUSES;
        const revenueSources = ['KF_SESSION', 'MINIAPP', 'ADMIN_MANUAL'] as const;
        const rows = await prisma.order.findMany({
          where: {
            createdAt: { gte: since, lt: until },
            status: { in: [...paidStatuses] },
            ...(raw.metric === 'revenue' ? { source: { in: [...revenueSources] } } : {}),
          },
          select: { createdAt: true, totalAmountFen: true },
        });

        const buckets = buildDayBuckets(since, until).map((d) => ({
          date: dayKey(d),
          totalFen: 0,
          orders: 0,
        }));
        for (const r of rows) {
          const idx = buckets.findIndex((b) => b.date === dayKey(r.createdAt));
          if (idx >= 0) {
            buckets[idx].orders += 1;
            if (raw.metric === 'revenue') buckets[idx].totalFen += r.totalAmountFen;
          }
        }

        const series = buckets.map((b) =>
          raw.metric === 'revenue'
            ? { date: b.date, revenueFen: b.totalFen, revenueYuan: (b.totalFen / 100).toFixed(2) }
            : { date: b.date, orders: b.orders },
        );
        return {
          metric: raw.metric,
          range: { expression, label, days: buckets.length },
          series,
          total:
            raw.metric === 'revenue'
              ? money(buckets.reduce((s, b) => s + b.totalFen, 0))
              : buckets.reduce((s, b) => s + b.orders, 0),
        };
      },
    },
    {
      name: 'query_product_sales_rank',
      label: '商品销量排行',
      description:
        '查询指定时间段内销量/营收 Top N 商品排行（按成交件数降序，多商品合单按明细行归属各商品）。' +
        '时间用 preset（today/7d/30d/90d）或 startDate+endDate 自定义。' +
        '回答「哪个产品卖得最好」「上个月卖得 top5 的商品」用这个。',
      inputSchema: z.object({
        ...timeParams,
        limit: z.number().int().optional().describe('排行条数，默认 10，最大 20'),
      }),
      execute: async (args) => {
        const raw = z
          .object({
            preset: PRESET_ENUM.optional(),
            startDate: z.string().optional(),
            endDate: z.string().optional(),
            limit: z.number().int().optional(),
          })
          .parse(args ?? {});
        const timeInput = normalizeTimeInput(raw);
        const { since, until, label, expression } = resolveTimeRange(timeInput);
        const limit = clampLimit(raw.limit);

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
          range: { expression, label },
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
