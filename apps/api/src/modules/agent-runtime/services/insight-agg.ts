import { PAID_LIKE_STATUSES, REVENUE_ORDER_SOURCES } from '@meiliclub/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * 经营看板聚合（纯函数，照 overview-agg / copilot-analytics-agg 先例：口径单源 + spec + 多消费点）。
 * 消费方：dashboard.getInsightBoard（经营看板页）与 boss agent 的
 * query_revenue_trend / query_product_sales_rank 工具（委托调用，工具层只做入参与格式化）。
 *
 * 口径约定（与既有单源对齐）：
 * - 有效营收 = PAID_LIKE_STATUSES × REVENUE_ORDER_SOURCES（shared 单源，含 STORE，排除 0 元兑换单）
 * - 商品排行 = 双源合并（新单按明细行 + 存量单按 productId），按成交件数降序 —— sales.tools 原口径
 * - 复购 = 窗口期内 contactId ∪ userId 任一主体 ≥2 单（STORE 单有 userId 无 contactId，归并后才不漏）
 *   ——仅经营看板使用；overview-agg 的复购口径（仅 contactId）不动，避免 boss 工具/日报历史口径漂移
 * - 公域 GMV = ExternalOrder 已核销（REDEEMED）paidAmountFen，按核销时间窗口 ——与 Order 体系独立，防双计
 */

export interface RevenueTrendPoint {
  date: string;
  revenueFen: number;
  revenueYuan: string;
  orders: number;
}

export interface RevenueBySourceRow {
  source: string;
  revenueFen: number;
}

export interface RevenueTrend {
  since: string;
  until: string;
  totalRevenueFen: number;
  totalOrders: number;
  /** 逐日序列（UTC+8 自然日） */
  series: RevenueTrendPoint[];
  /** 逐日 × 来源的营收拆分（来源堆叠图用；键为 REVENUE_ORDER_SOURCES 成员） */
  bySourceDaily: {
    date: string;
    KF_SESSION: number;
    MINIAPP: number;
    ADMIN_MANUAL: number;
    STORE: number;
  }[];
  /** 窗口内来源汇总（降序） */
  bySource: RevenueBySourceRow[];
}

export interface ProductRankItem {
  rank: number;
  productId: string;
  productName: string;
  category: string | null;
  orderCount: number;
  revenueFen: number;
}

export interface StoreBreakdownRow {
  storeId: string;
  storeName: string;
  orderCount: number;
  revenueFen: number;
}

export interface CustomerGrowthPoint {
  date: string;
  contacts: number; // 新增好友（externalUserId 非空口径，同 overview-agg）
  users: number; // 新增会员（User 注册）
}

export interface InsightBoardData {
  kpi: {
    revenueFen: number;
    orders: number;
    avgOrderFen: number;
    externalGmvFen: number;
    externalRedeemed: number;
    repurchaseDone: number;
    repurchaseTotal: number;
  };
  revenueTrend: RevenueTrend;
  productRank: { items: ProductRankItem[] };
  customerGrowth: { series: CustomerGrowthPoint[] };
  storeBreakdown: { items: StoreBreakdownRow[] };
}

/** UTC+8 日桶（同 copilot-analytics-agg / llm-trace 单源约定） */
function dayBucketUtc8(t: Date): string {
  return new Date(t.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** [from, to) 连续日桶（UTC+8 正午锚点，正午锚点下 UTC 日期 == UTC+8 日期；until 为排他边界） */
function dayRangeUtc8(from: Date, to: Date): string[] {
  const keys: string[] = [];
  const startMs = new Date(`${dayBucketUtc8(from)}T12:00:00+08:00`).getTime();
  const endMs = new Date(`${dayBucketUtc8(to)}T12:00:00+08:00`).getTime();
  for (let cur = startMs; cur < endMs; cur += 24 * 3_600_000) {
    keys.push(new Date(cur).toISOString().slice(0, 10));
  }
  return keys;
}

const EMPTY_SOURCE_ROW: {
  KF_SESSION: number;
  MINIAPP: number;
  ADMIN_MANUAL: number;
  STORE: number;
} = { KF_SESSION: 0, MINIAPP: 0, ADMIN_MANUAL: 0, STORE: 0 };

/**
 * 营收趋势：按 UTC+8 自然日分桶。
 * revenueSourceFiltered=true 时行按 REVENUE_ORDER_SOURCES 过滤（营收口径），
 * false 时不过滤（订单量口径，含兑换单）——与 sales.tools 原行为逐位对齐。
 */
export async function computeRevenueTrend(
  prisma: PrismaService,
  since: Date,
  until: Date,
  opts: { revenueSourceFiltered: boolean },
): Promise<RevenueTrend> {
  const rows = await prisma.order.findMany({
    where: {
      createdAt: { gte: since, lt: until },
      status: { in: [...PAID_LIKE_STATUSES] },
      ...(opts.revenueSourceFiltered ? { source: { in: [...REVENUE_ORDER_SOURCES] } } : {}),
    },
    select: { createdAt: true, totalAmountFen: true, source: true },
  });

  // 桶序列 = 预生成 [bucket(since), bucket(until)) ∪ rows 实际桶键
  // （until 为瞬时时间时预生成序列缺"今天"桶，并入行桶防窗口内数据静默丢失）
  const rowDays = new Set(rows.map((r) => dayBucketUtc8(r.createdAt)));
  const dates = [...new Set([...dayRangeUtc8(since, until), ...rowDays])].sort();
  const byDay = new Map<string, { totalFen: number; orders: number }>(
    dates.map((date) => [date, { totalFen: 0, orders: 0 }]),
  );
  const byDaySource = new Map<string, typeof EMPTY_SOURCE_ROW>(
    dates.map((date) => [date, { ...EMPTY_SOURCE_ROW }]),
  );
  const bySourceTotal = new Map<string, number>();

  for (const r of rows) {
    const day = dayBucketUtc8(r.createdAt);
    const bucket = byDay.get(day);
    if (!bucket) continue;
    bucket.orders += 1;
    const source = (r.source as string) ?? '';
    if (REVENUE_ORDER_SOURCES.includes(source as (typeof REVENUE_ORDER_SOURCES)[number])) {
      bucket.totalFen += r.totalAmountFen;
      const srcBucket = byDaySource.get(day)!;
      srcBucket[source as keyof typeof EMPTY_SOURCE_ROW] += r.totalAmountFen;
      bySourceTotal.set(source, (bySourceTotal.get(source) ?? 0) + r.totalAmountFen);
    }
  }

  return {
    since: since.toISOString(),
    until: until.toISOString(),
    totalRevenueFen: [...byDay.values()].reduce((s, b) => s + b.totalFen, 0),
    totalOrders: [...byDay.values()].reduce((s, b) => s + b.orders, 0),
    series: dates.map((date) => {
      const b = byDay.get(date)!;
      return {
        date,
        revenueFen: b.totalFen,
        revenueYuan: (b.totalFen / 100).toFixed(2),
        orders: b.orders,
      };
    }),
    bySourceDaily: dates.map((date) => ({ date, ...(byDaySource.get(date)! ?? EMPTY_SOURCE_ROW) })),
    bySource: [...bySourceTotal.entries()]
      .map(([source, revenueFen]) => ({ source, revenueFen }))
      .sort((a, b) => b.revenueFen - a.revenueFen),
  };
}

/**
 * 商品销量排行：双源合并（新单按明细行 + 存量单按 productId），按成交件数降序。
 * 原样抽取自 sales.tools query_product_sales_rank（口径不动，boss 工具改委托调用）。
 */
export async function computeProductSalesRank(
  prisma: PrismaService,
  since: Date,
  until: Date,
  opts: { limit: number; storeId?: string },
): Promise<{ items: ProductRankItem[] }> {
  const paidStatuses = PAID_LIKE_STATUSES;
  const rangeWhere: Record<string, unknown> = {
    createdAt: { gte: since, lt: until },
    status: { in: [...paidStatuses] },
    ...(opts.storeId ? { storeId: opts.storeId } : {}),
  };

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
    .slice(0, opts.limit);

  const productIds = ranked.map(([id]) => id);
  const products = productIds.length
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true, category: true, priceFen: true },
      })
    : [];
  const nameOf = (id: string) => products.find((p) => p.id === id)?.name ?? '（已下架/删除）';
  const categoryOf = (id: string) => products.find((p) => p.id === id)?.category ?? null;

  return {
    items: ranked.map(([productId, agg], i) => ({
      rank: i + 1,
      productId,
      productName: nameOf(productId),
      category: categoryOf(productId),
      orderCount: agg.orderCount,
      revenueFen: agg.totalFen,
    })),
  };
}

/** 门店营收分解（门店维度核心）：PAID_LIKE × 有门店归属的订单，按门店聚合 */
export async function computeStoreBreakdown(
  prisma: PrismaService,
  since: Date,
  until: Date,
): Promise<{ items: StoreBreakdownRow[] }> {
  const groups = await prisma.order.groupBy({
    by: ['storeId'],
    _count: { _all: true },
    _sum: { totalAmountFen: true },
    where: {
      createdAt: { gte: since, lt: until },
      status: { in: [...PAID_LIKE_STATUSES] },
      storeId: { not: null },
    },
  });

  const storeIds = groups.map((g) => g.storeId).filter((id): id is string => !!id);
  const stores = storeIds.length
    ? await prisma.store.findMany({
        where: { id: { in: storeIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameOf = (id: string) => stores.find((s) => s.id === id)?.name ?? '（已删除门店）';

  return {
    items: groups
      .map((g) => ({
        storeId: g.storeId!,
        storeName: nameOf(g.storeId!),
        orderCount: g._count._all,
        revenueFen: g._sum.totalAmountFen ?? 0,
      }))
      .sort((a, b) => b.revenueFen - a.revenueFen),
  };
}

/** 客户增长：新增好友（Contact.externalUserId 非空）与新增会员（User）按日 */
export async function computeCustomerGrowth(
  prisma: PrismaService,
  since: Date,
  until: Date,
): Promise<{ series: CustomerGrowthPoint[] }> {
  const [contactRows, userRows] = await Promise.all([
    prisma.contact.findMany({
      where: { externalUserId: { not: null }, createdAt: { gte: since, lt: until } },
      select: { createdAt: true },
    }),
    prisma.user.findMany({
      where: { createdAt: { gte: since, lt: until } },
      select: { createdAt: true },
    }),
  ]);

  // 桶序列同 computeRevenueTrend：预生成 ∪ 行桶（until 瞬时时补"今天"桶，两图序列长度对齐）
  const rowDays = new Set([...contactRows, ...userRows].map((r) => dayBucketUtc8(r.createdAt)));
  const dates = [...new Set([...dayRangeUtc8(since, until), ...rowDays])].sort();
  const byDay = new Map<string, { contacts: number; users: number }>(
    dates.map((date) => [date, { contacts: 0, users: 0 }]),
  );
  for (const r of contactRows) {
    const day = dayBucketUtc8(r.createdAt);
    const bucket = byDay.get(day);
    if (bucket) bucket.contacts += 1;
  }
  for (const r of userRows) {
    const day = dayBucketUtc8(r.createdAt);
    const bucket = byDay.get(day);
    if (bucket) bucket.users += 1;
  }

  return {
    series: dates.map((date) => ({ date, ...(byDay.get(date)! ?? { contacts: 0, users: 0 }) })),
  };
}

/**
 * 复购率（经营看板口径）：窗口期内 contactId ∪ userId 任一主体 ≥2 单占比。
 * STORE 单只有 userId，归并两主体后才不漏线下复购。
 */
export async function computeRepurchase(
  prisma: PrismaService,
  since: Date,
  until: Date,
): Promise<{ done: number; total: number }> {
  const [contactGroups, userGroups] = await Promise.all([
    prisma.order.groupBy({
      by: ['contactId'],
      _count: { _all: true },
      where: {
        createdAt: { gte: since, lt: until },
        status: { in: [...PAID_LIKE_STATUSES] },
        contactId: { not: null },
      },
    }),
    prisma.order.groupBy({
      by: ['userId'],
      _count: { _all: true },
      where: {
        createdAt: { gte: since, lt: until },
        status: { in: [...PAID_LIKE_STATUSES] },
        userId: { not: null },
      },
    }),
  ]);

  // 并集口径：任一主体（联系人/会员）在窗口内 ≥2 单即计为复购
  const totalKeys = new Set<string>();
  const doneKeys = new Set<string>();
  for (const g of contactGroups) {
    if (!g.contactId) continue;
    totalKeys.add(`c:${g.contactId}`);
    if (g._count._all >= 2) doneKeys.add(`c:${g.contactId}`);
  }
  for (const g of userGroups) {
    if (!g.userId) continue;
    totalKeys.add(`u:${g.userId}`);
    if (g._count._all >= 2) doneKeys.add(`u:${g.userId}`);
  }
  return { done: doneKeys.size, total: totalKeys.size };
}

/**
 * 公域 GMV：ExternalOrder 已核销（REDEEMED）金额，按核销时间窗口。
 * 与 Order 体系独立展示（防双计）：总 GMV = 私域营收 + 公域已核销。
 */
export async function computeExternalGmv(
  prisma: PrismaService,
  since: Date,
  until: Date,
): Promise<{ totalFen: number; redeemedCount: number }> {
  const agg = await prisma.externalOrder.aggregate({
    _sum: { paidAmountFen: true },
    _count: { _all: true },
    where: { status: 'REDEEMED', redeemedAt: { gte: since, lt: until } },
  });
  return {
    totalFen: agg._sum.paidAmountFen ?? 0,
    redeemedCount: agg._count._all,
  };
}

/** 经营看板一次聚合（getInsightBoard 消费）：KPI + 趋势 + 排行 + 客户增长 + 门店分解 */
export async function computeInsightBoard(
  prisma: PrismaService,
  since: Date,
  until: Date,
  opts: { storeId?: string },
): Promise<InsightBoardData> {
  const [revenueTrend, productRank, customerGrowth, storeBreakdown, repurchase, externalGmv] =
    await Promise.all([
      computeRevenueTrend(prisma, since, until, { revenueSourceFiltered: true }),
      computeProductSalesRank(prisma, since, until, { limit: 10, storeId: opts.storeId }),
      computeCustomerGrowth(prisma, since, until),
      computeStoreBreakdown(prisma, since, until),
      computeRepurchase(prisma, since, until),
      computeExternalGmv(prisma, since, until),
    ]);

  return {
    kpi: {
      revenueFen: revenueTrend.totalRevenueFen,
      orders: revenueTrend.totalOrders,
      avgOrderFen:
        revenueTrend.totalOrders > 0
          ? Math.round(revenueTrend.totalRevenueFen / revenueTrend.totalOrders)
          : 0,
      externalGmvFen: externalGmv.totalFen,
      externalRedeemed: externalGmv.redeemedCount,
      repurchaseDone: repurchase.done,
      repurchaseTotal: repurchase.total,
    },
    revenueTrend,
    productRank,
    customerGrowth,
    storeBreakdown,
  };
}

// ─── 门店健康度：归因营收（方案 2026-12-10 拍板 3）─────────────────────────

export interface AttributedRevenueBucket {
  revenueFen: number;
  orders: number;
}

export interface AttributedStoreRevenue {
  /** storeId → 归因营收/单数（直归单 + 绑定归因单合并；键 = Order.storeId，非 Store.externalId） */
  byStore: Map<string, AttributedRevenueBucket>;
  /** 无任何门店归属（只进大盘） */
  unattributed: AttributedRevenueBucket;
  /** 窗口内营收大盘（= byStore 合计 + unattributed） */
  total: AttributedRevenueBucket;
}

/**
 * 门店归因营收（门店健康度专用口径，/insight 既有 computeStoreBreakdown 不动防历史漂移）：
 * - 有效营收 = PAID_LIKE_STATUSES × REVENUE_ORDER_SOURCES（shared 单源，排除 0 元兑换单）
 * - 单据 storeId 非空（STORE/STORE_COUPON 源）→ 归该店
 * - 否则按下单人「当前 ACTIVE ChannelBinding.storeId」归因（拍板 3：顾客归属门店的线上单也归因；
 *   按当前绑定、无时点回溯——绑定低频漂移可接受，页面标注口径）
 * - 两者皆无 → 不归店只进大盘（unattributed）
 * - 一人一条 ACTIVE 绑定（partial unique channel_bindings_active_user_uq 已保证），无双计
 * - 窗口语义与 computeRevenueTrend 一致：UTC+8 日桶、[since, until) 排他
 */
export async function computeAttributedStoreRevenue(
  prisma: PrismaService,
  since: Date,
  until: Date,
): Promise<AttributedStoreRevenue> {
  const rows = await prisma.order.findMany({
    where: {
      createdAt: { gte: since, lt: until },
      status: { in: [...PAID_LIKE_STATUSES] },
      source: { in: [...REVENUE_ORDER_SOURCES] },
    },
    select: { storeId: true, userId: true, totalAmountFen: true },
  });

  // 需要绑定归因的下单人（storeId 空、userId 非空的单）
  const bindUserIds = [
    ...new Set(rows.filter((r) => !r.storeId && r.userId).map((r) => r.userId!)),
  ];
  const bindings = bindUserIds.length
    ? await prisma.channelBinding.findMany({
        where: { userId: { in: bindUserIds }, status: 'ACTIVE', storeId: { not: null } },
        select: { userId: true, storeId: true },
      })
    : [];
  // Map 语义：即便脏数据出现多条 ACTIVE 也只计一店（无双计）
  const storeOfUser = new Map(bindings.map((b) => [b.userId, b.storeId!]));

  const byStore = new Map<string, AttributedRevenueBucket>();
  const unattributed: AttributedRevenueBucket = { revenueFen: 0, orders: 0 };
  const total: AttributedRevenueBucket = { revenueFen: 0, orders: 0 };
  const add = (b: AttributedRevenueBucket, fen: number) => {
    b.revenueFen += fen;
    b.orders += 1;
    total.revenueFen += fen;
    total.orders += 1;
  };
  for (const r of rows) {
    const storeId = r.storeId ?? (r.userId ? (storeOfUser.get(r.userId) ?? null) : null);
    if (storeId) {
      const bucket = byStore.get(storeId) ?? { revenueFen: 0, orders: 0 };
      add(bucket, r.totalAmountFen);
      byStore.set(storeId, bucket);
    } else {
      add(unattributed, r.totalAmountFen);
    }
  }
  return { byStore, unattributed, total };
}
