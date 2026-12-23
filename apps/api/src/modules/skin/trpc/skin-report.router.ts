import { z } from 'zod';
import {
  SkinMetricsSchema,
  SkinRecommendSchema,
  toSkinMetricViews,
  type SkinMetricView,
  type SkinRecommend,
} from '@meiliclub/shared';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import type { PrismaService } from '../../../prisma/prisma.service';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseStartDate(raw?: string): Date | undefined {
  if (!raw?.trim()) return undefined;
  const s = raw.trim();
  const d = DATE_ONLY_RE.test(s) ? new Date(`${s}T00:00:00.000Z`) : new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function parseEndDate(raw?: string): Date | undefined {
  if (!raw?.trim()) return undefined;
  const s = raw.trim();
  const d = DATE_ONLY_RE.test(s) ? new Date(`${s}T23:59:59.999Z`) : new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export function parseSkinRecommend(raw: unknown): SkinRecommend {
  const parsed = SkinRecommendSchema.safeParse(raw);
  return parsed.success ? parsed.data : { items: [] };
}

export function computeMetricViewsAndScore(rawMetrics: unknown): {
  metricViews: SkinMetricView[];
  overallScore: number | null;
} {
  const parsed = SkinMetricsSchema.safeParse(rawMetrics);
  if (!parsed.success) {
    return { metricViews: [], overallScore: null };
  }
  const metricViews = toSkinMetricViews(parsed.data);
  const scored = metricViews.filter((m) => m.direction !== 'neutral');
  const overallScore =
    scored.length > 0
      ? Math.round(scored.reduce((sum, m) => sum + m.score, 0) / scored.length)
      : null;
  return { metricViews, overallScore };
}

const skinReportListInputSchema = z
  .object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    userId: z.string().min(1).optional(),
    skinType: z.string().trim().min(1).optional(),
    source: z.enum(['SOFT', 'DEVICE']).optional(),
    keyword: z.string().trim().min(1).optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
  })
  .optional();

export type SkinReportListInput = z.infer<typeof skinReportListInputSchema>;

type ConversionEventsByUser = {
  couponTimes: Map<string, number[]>;
  orderTimes: Map<string, number[]>;
};

async function loadConversionEvents(
  prisma: PrismaService,
  userIds: string[],
): Promise<ConversionEventsByUser> {
  const couponTimes = new Map<string, number[]>();
  const orderTimes = new Map<string, number[]>();
  if (userIds.length === 0) return { couponTimes, orderTimes };

  const [coupons, orders] = await Promise.all([
    prisma.coupon.findMany({
      where: {
        OR: [{ userId: { in: userIds } }, { claimedUserId: { in: userIds } }],
      },
      select: { userId: true, claimedUserId: true, createdAt: true },
    }),
    prisma.order.findMany({
      where: {
        userId: { in: userIds },
        status: { notIn: ['CANCELLED', 'REFUNDED'] },
      },
      select: { userId: true, createdAt: true },
    }),
  ]);

  const pushTime = (map: Map<string, number[]>, uid: string | null | undefined, at: Date) => {
    if (!uid) return;
    const t = at.getTime();
    const list = map.get(uid);
    if (list) list.push(t);
    else map.set(uid, [t]);
  };

  for (const c of coupons) {
    if (c.userId) pushTime(couponTimes, c.userId, c.createdAt);
    if (c.claimedUserId && c.claimedUserId !== c.userId) {
      pushTime(couponTimes, c.claimedUserId, c.createdAt);
    }
  }
  for (const o of orders) {
    pushTime(orderTimes, o.userId, o.createdAt);
  }

  return { couponTimes, orderTimes };
}

function hasEventAtOrAfter(map: Map<string, number[]>, userId: string, sinceMs: number): boolean {
  const list = map.get(userId);
  if (!list?.length) return false;
  return list.some((t) => t >= sinceMs);
}

/** 分页查询测肤报告（绝不回传 photoUrl 人脸原图路径，仅透出 hasPhoto 标记） */
export async function listSkinReports(prisma: PrismaService, input?: SkinReportListInput) {
  const page = input?.page ?? 1;
  const pageSize = input?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (input?.userId) where.userId = input.userId;
  if (input?.skinType) where.skinType = input.skinType;
  if (input?.source) where.source = input.source;

  const gte = parseStartDate(input?.startDate);
  const lte = parseEndDate(input?.endDate);
  if (gte || lte) {
    where.reportedAt = {
      ...(gte ? { gte } : {}),
      ...(lte ? { lte } : {}),
    };
  }

  if (input?.keyword) {
    const kw = input.keyword;
    where.user = {
      OR: [
        { nickname: { contains: kw, mode: 'insensitive' } },
        { phone: { contains: kw, mode: 'insensitive' } },
        { username: { contains: kw, mode: 'insensitive' } },
      ],
    };
  }

  const [rows, total] = await Promise.all([
    prisma.skinReport.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ reportedAt: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        userId: true,
        source: true,
        metrics: true,
        skinType: true,
        concerns: true,
        summary: true,
        recommend: true,
        photoUrl: true,
        reportedAt: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            nickname: true,
            avatar: true,
            phone: true,
            contacts: {
              select: { id: true },
              orderBy: { lastActiveAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    }),
    prisma.skinReport.count({ where }),
  ]);

  const userIds = Array.from(new Set(rows.map((r) => r.userId)));
  const { couponTimes, orderTimes } = await loadConversionEvents(prisma, userIds);

  const items = rows.map((row) => {
    const contactId = row.user?.contacts?.[0]?.id ?? null;
    const customerId = contactId ?? `u_${row.userId}`;
    const { metricViews, overallScore } = computeMetricViewsAndScore(row.metrics);
    const recommend = parseSkinRecommend(row.recommend);
    const recommendServiceCount = recommend.items.filter((i) => i.kind === 'service').length;
    const recommendGoodsCount = recommend.items.filter((i) => i.kind === 'goods').length;
    const reportedMs = row.reportedAt.getTime();

    return {
      id: row.id,
      userId: row.userId,
      contactId,
      customerId,
      user: {
        id: row.user?.id ?? row.userId,
        nickname: row.user?.nickname ?? null,
        avatar: row.user?.avatar ?? null,
        phone: row.user?.phone ?? null,
      },
      source: row.source,
      skinType: row.skinType,
      concerns: parseStringArray(row.concerns),
      summary: row.summary,
      overallScore,
      metricViews,
      recommendCount: recommend.items.length,
      recommendServiceCount,
      recommendGoodsCount,
      hasPhoto: Boolean(row.photoUrl),
      hasClaimedCouponAfter: hasEventAtOrAfter(couponTimes, row.userId, reportedMs),
      hasOrderedAfter: hasEventAtOrAfter(orderTimes, row.userId, reportedMs),
      reportedAt: row.reportedAt,
      createdAt: row.createdAt,
    };
  });

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

/** 测肤洞察顶部聚合概览 */
export async function getSkinReportStats(prisma: PrismaService, now = new Date()) {
  const since7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [totalReports, recent7Rows, recent30Rows, skinTypeGroups, firstReportByUser] =
    await Promise.all([
      prisma.skinReport.count(),
      prisma.skinReport.findMany({
        where: { reportedAt: { gte: since7d } },
        distinct: ['userId'],
        select: { userId: true },
      }),
      prisma.skinReport.findMany({
        where: { reportedAt: { gte: since30d } },
        distinct: ['userId'],
        select: { userId: true },
      }),
      prisma.skinReport.groupBy({
        by: ['skinType'],
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
      prisma.skinReport.groupBy({
        by: ['userId'],
        _min: { reportedAt: true },
      }),
    ]);

  const testedUserIds = firstReportByUser.map((r) => r.userId);
  const { couponTimes, orderTimes } = await loadConversionEvents(prisma, testedUserIds);

  let convertedCouponUsers = 0;
  let convertedOrderUsers = 0;
  let convertedUsers = 0;

  for (const row of firstReportByUser) {
    const firstMs = row._min.reportedAt ? row._min.reportedAt.getTime() : 0;
    const hasCoupon = hasEventAtOrAfter(couponTimes, row.userId, firstMs);
    const hasOrder = hasEventAtOrAfter(orderTimes, row.userId, firstMs);
    if (hasCoupon) convertedCouponUsers += 1;
    if (hasOrder) convertedOrderUsers += 1;
    if (hasCoupon || hasOrder) convertedUsers += 1;
  }

  const totalTestedUsers = firstReportByUser.length;
  const conversionRate =
    totalTestedUsers > 0 ? Math.round((convertedUsers / totalTestedUsers) * 1000) / 10 : 0;

  return {
    totalReports,
    totalTestedUsers,
    recent7DaysUsers: recent7Rows.length,
    recent30DaysUsers: recent30Rows.length,
    skinTypeDistribution: skinTypeGroups.map((g) => ({
      skinType: g.skinType,
      count: g._count.id,
    })),
    convertedCouponUsers,
    convertedOrderUsers,
    convertedUsers,
    conversionRate,
  };
}

/** 单条测肤报告完整详情（含冻结推荐方案快照与六项指标分项分；绝不回传 photoUrl） */
export async function getSkinReportDetail(prisma: PrismaService, id: string) {
  const row = await prisma.skinReport.findUnique({
    where: { id },
    select: {
      id: true,
      userId: true,
      source: true,
      metrics: true,
      skinType: true,
      concerns: true,
      summary: true,
      advice: true,
      answers: true,
      photoUrl: true,
      consentAt: true,
      recommend: true,
      reportedAt: true,
      createdAt: true,
      updatedAt: true,
      user: {
        select: {
          id: true,
          nickname: true,
          avatar: true,
          phone: true,
          contacts: {
            select: { id: true },
            orderBy: { lastActiveAt: 'desc' },
            take: 1,
          },
        },
      },
    },
  });

  if (!row) {
    throw new NotFoundBusinessException('SkinReport', id);
  }

  const contactId = row.user?.contacts?.[0]?.id ?? null;
  const customerId = contactId ?? `u_${row.userId}`;
  const { metricViews, overallScore } = computeMetricViewsAndScore(row.metrics);
  const recommend = parseSkinRecommend(row.recommend);
  const { couponTimes, orderTimes } = await loadConversionEvents(prisma, [row.userId]);
  const reportedMs = row.reportedAt.getTime();

  return {
    id: row.id,
    userId: row.userId,
    contactId,
    customerId,
    user: {
      id: row.user?.id ?? row.userId,
      nickname: row.user?.nickname ?? null,
      avatar: row.user?.avatar ?? null,
      phone: row.user?.phone ?? null,
    },
    source: row.source,
    skinType: row.skinType,
    concerns: parseStringArray(row.concerns),
    summary: row.summary,
    advice: parseStringArray(row.advice),
    answers:
      row.answers && typeof row.answers === 'object' && !Array.isArray(row.answers)
        ? (row.answers as Record<string, string>)
        : null,
    overallScore,
    metricViews,
    recommend,
    hasPhoto: Boolean(row.photoUrl),
    consentAt: row.consentAt,
    hasClaimedCouponAfter: hasEventAtOrAfter(couponTimes, row.userId, reportedMs),
    hasOrderedAfter: hasEventAtOrAfter(orderTimes, row.userId, reportedMs),
    reportedAt: row.reportedAt,
    createdAt: row.createdAt,
  };
}

export const skinReportRouter = router({
  list: permissionProcedure('contact', 'read')
    .input(skinReportListInputSchema)
    .query(({ ctx, input }) => listSkinReports(ctx.prisma, input)),

  stats: permissionProcedure('contact', 'read').query(({ ctx }) => getSkinReportStats(ctx.prisma)),

  getOne: permissionProcedure('contact', 'read')
    .input(z.object({ id: z.string().min(1) }))
    .query(({ ctx, input }) => getSkinReportDetail(ctx.prisma, input.id)),
});
