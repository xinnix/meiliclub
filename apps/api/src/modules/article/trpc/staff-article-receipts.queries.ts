import { z } from 'zod';
import type { PrismaService } from '../../../prisma/prisma.service';

export const staffArticleReadsQuerySchema = z
  .object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    articleId: z.string().min(1).optional(),
    keyword: z.string().trim().min(1).optional(),
  })
  .optional();

export const staffContentReceiptsQuerySchema = z
  .object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    status: z.enum(['ALLOCATED', 'REMIXED', 'PUBLISHED']).optional(),
    contentTaskId: z.string().min(1).optional(),
    keyword: z.string().trim().min(1).optional(),
  })
  .optional();

export type StaffArticleReadsQueryInput = z.infer<typeof staffArticleReadsQuerySchema>;
export type StaffContentReceiptsQueryInput = z.infer<typeof staffContentReceiptsQuerySchema>;

function parsePlatforms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

/**
 * 员工资讯阅读统计与最近阅读记录（StaffArticleRead）：
 * - 按文章汇总已读人数与最近阅读时间；
 * - 分页返回最近阅读明细（支持按文章与关键词筛选；绝不回传 StaffAccount.phone）。
 */
export async function listStaffArticleReads(
  prisma: PrismaService,
  input?: StaffArticleReadsQueryInput,
) {
  const page = input?.page ?? 1;
  const pageSize = input?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (input?.articleId) where.articleId = input.articleId;
  if (input?.keyword) {
    const kw = input.keyword;
    where.OR = [
      { article: { title: { contains: kw, mode: 'insensitive' } } },
      {
        staffAccount: {
          OR: [
            { name: { contains: kw, mode: 'insensitive' } },
            { dealerName: { contains: kw, mode: 'insensitive' } },
          ],
        },
      },
    ];
  }

  const [grouped, rows, total] = await Promise.all([
    prisma.staffArticleRead.groupBy({
      by: ['articleId'],
      ...(input?.articleId ? { where: { articleId: input.articleId } } : {}),
      _count: { id: true },
      _max: { readAt: true },
      orderBy: { _count: { id: 'desc' } },
      take: 30,
    }),
    prisma.staffArticleRead.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ readAt: 'desc' }],
      select: {
        id: true,
        articleId: true,
        staffAccountId: true,
        readAt: true,
        article: {
          select: {
            id: true,
            title: true,
            category: true,
            audience: true,
            status: true,
          },
        },
        staffAccount: {
          select: {
            id: true,
            name: true,
            scope: true,
            dealerName: true,
            staffExtId: true,
          },
        },
      },
    }),
    prisma.staffArticleRead.count({ where }),
  ]);

  const statArticleIds = grouped.map((g) => g.articleId);
  const articleMeta =
    statArticleIds.length > 0
      ? await prisma.article.findMany({
          where: { id: { in: statArticleIds } },
          select: {
            id: true,
            title: true,
            category: true,
            audience: true,
            status: true,
            publishedAt: true,
          },
        })
      : [];
  const articleMap = new Map(articleMeta.map((a) => [a.id, a]));

  const articleStats = grouped.map((g) => {
    const meta = articleMap.get(g.articleId);
    return {
      articleId: g.articleId,
      title: meta?.title ?? '（文章已删或未知）',
      category: meta?.category ?? null,
      audience: meta?.audience ?? null,
      status: meta?.status ?? null,
      publishedAt: meta?.publishedAt ?? null,
      readCount: g._count.id,
      lastReadAt: g._max.readAt ?? null,
    };
  });

  return {
    articleStats,
    items: rows,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

/**
 * 员工内容签收与转发回执（StaffContentReceipt）：
 * - 按状态聚合概览 + 分页明细（支持状态/内容任务/关键词筛选；绝不回传 StaffAccount.phone）。
 */
export async function listStaffContentReceipts(
  prisma: PrismaService,
  input?: StaffContentReceiptsQueryInput,
) {
  const page = input?.page ?? 1;
  const pageSize = input?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (input?.status) where.status = input.status;
  if (input?.contentTaskId) where.contentTaskId = input.contentTaskId;
  if (input?.keyword) {
    const kw = input.keyword;
    where.OR = [
      { contentTask: { title: { contains: kw, mode: 'insensitive' } } },
      {
        staffAccount: {
          OR: [
            { name: { contains: kw, mode: 'insensitive' } },
            { dealerName: { contains: kw, mode: 'insensitive' } },
          ],
        },
      },
    ];
  }

  const [statusGroups, rows, total] = await Promise.all([
    prisma.staffContentReceipt.groupBy({
      by: ['status'],
      _count: { id: true },
    }),
    prisma.staffContentReceipt.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ updatedAt: 'desc' }],
      select: {
        id: true,
        contentTaskId: true,
        staffAccountId: true,
        status: true,
        remix: true,
        publishedPlatforms: true,
        publishedAt: true,
        createdAt: true,
        updatedAt: true,
        contentTask: {
          select: {
            id: true,
            title: true,
            channel: true,
            contentType: true,
            status: true,
            staffDispatchedAt: true,
          },
        },
        staffAccount: {
          select: {
            id: true,
            name: true,
            scope: true,
            dealerName: true,
            staffExtId: true,
          },
        },
      },
    }),
    prisma.staffContentReceipt.count({ where }),
  ]);

  let allocatedCount = 0;
  let remixedCount = 0;
  let publishedCount = 0;
  for (const g of statusGroups) {
    if (g.status === 'ALLOCATED') allocatedCount = g._count.id;
    else if (g.status === 'REMIXED') remixedCount = g._count.id;
    else if (g.status === 'PUBLISHED') publishedCount = g._count.id;
  }

  const items = rows.map((row) => ({
    id: row.id,
    contentTaskId: row.contentTaskId,
    staffAccountId: row.staffAccountId,
    status: row.status,
    hasRemix: Boolean(row.remix),
    publishedPlatforms: parsePlatforms(row.publishedPlatforms),
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    contentTask: row.contentTask,
    staffAccount: row.staffAccount,
  }));

  return {
    summary: {
      totalCount: allocatedCount + remixedCount + publishedCount,
      allocatedCount,
      remixedCount,
      publishedCount,
    },
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}
