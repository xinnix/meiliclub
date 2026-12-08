import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type { StaffInfoListQuery } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';

/** 员工可见受众（M5-N1）：CUSTOMER-only 文章对员工端不可见 */
const STAFF_VISIBLE_AUDIENCES = ['STAFF', 'BOTH'] as const;

const INFO_LIST_SELECT = {
  id: true,
  title: true,
  summary: true,
  coverImage: true,
  category: true,
  isPinned: true,
  viewCount: true,
  publishedAt: true,
} satisfies Prisma.ArticleSelect;

/** 员工可见资讯 where（方案 §七）：STAFF/BOTH 全员可见，不按范围分流 */
function staffVisibleWhere(extra: Prisma.ArticleWhereInput = {}): Prisma.ArticleWhereInput {
  return {
    status: 'PUBLISHED',
    deletedAt: null,
    audience: { in: [...STAFF_VISIBLE_AUDIENCES] },
    ...extra,
  };
}

/**
 * 员工端资讯面（方案 §五 5.2 / M5-N1）：
 * GET /api/staff/info（列表）、/info/unread-count、POST /info/:id/read、/info/read-all、
 * GET /info/:id（详情）。已读落 staff_article_reads（(articleId, staffAccountId) 唯一 = 幂等边界）。
 * 顾客可见性过滤在 ArticleService（公开 REST），本服务只管员工可见面。
 * 评论/点赞是 M5-N2：commentsCount 恒 0、comments 恒空数组，字段先留好。
 */
@Injectable()
export class StaffInfoService {
  constructor(private readonly prisma: PrismaService) {}

  /** 资讯列表：置顶优先 → sort → 发布时间倒序（照公开端点排序先例） */
  async list(staffAccountId: string, query: StaffInfoListQuery) {
    const where = staffVisibleWhere(query.category ? { category: query.category } : {});
    const skip = (query.page - 1) * query.pageSize;

    const [items, total, reads] = await Promise.all([
      this.prisma.article.findMany({
        where,
        orderBy: [{ isPinned: 'desc' }, { sort: 'asc' }, { publishedAt: 'desc' }],
        skip,
        take: query.pageSize,
        select: INFO_LIST_SELECT,
      }),
      this.prisma.article.count({ where }),
      this.prisma.staffArticleRead.findMany({
        where: { staffAccountId },
        select: { articleId: true },
      }),
    ]);

    const readIds = new Set(reads.map((r) => r.articleId));
    const data = items.map((a) => ({
      ...a,
      unread: !readIds.has(a.id),
      commentsCount: 0, // M5-N2 评论/点赞接入后改为真实计数
      aiOneLine: a.summary ?? null, // 本批取 summary 顶位；N2 换 aiSummary.points[0]
    }));

    return {
      data,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  /** 未读数（角标 + 简报卡） */
  async unreadCount(staffAccountId: string) {
    const count = await this.prisma.article.count({
      where: staffVisibleWhere({ reads: { none: { staffAccountId } } }),
    });
    return { count };
  }

  /** 标已读（幂等 upsert：首读时间不因重读刷新）；员工不可见文章按 404 处理 */
  async markRead(staffAccountId: string, articleId: string) {
    await this.assertStaffVisible(articleId);
    await this.prisma.staffArticleRead.upsert({
      where: { articleId_staffAccountId: { articleId, staffAccountId } },
      create: { articleId, staffAccountId },
      update: {},
    });
    return { read: true };
  }

  /** 全部已读：本批员工可见文章批量建已读行，已读过的跳过 */
  async markAllRead(staffAccountId: string) {
    const articles = await this.prisma.article.findMany({
      where: staffVisibleWhere(),
      select: { id: true },
    });
    if (articles.length === 0) return { updated: 0 };
    const result = await this.prisma.staffArticleRead.createMany({
      data: articles.map((a) => ({ articleId: a.id, staffAccountId })),
      skipDuplicates: true,
    });
    return { updated: result.count };
  }

  /** 详情全文 + 已读标（进详情由前端再调 read 标记） */
  async getDetail(staffAccountId: string, articleId: string) {
    const article = await this.prisma.article.findFirst({
      where: staffVisibleWhere({ id: articleId }),
    });
    if (!article) throw new NotFoundException('资讯不存在');
    const read = await this.prisma.staffArticleRead.findUnique({
      where: { articleId_staffAccountId: { articleId, staffAccountId } },
      select: { readAt: true },
    });
    return {
      ...article,
      read: !!read,
      comments: [], // M5-N2 接入评论表后填充 VISIBLE 评论
    };
  }

  /** 员工可见性校验：越权/不存在的文章一律 404（不泄露存在性，同 staff-tasks 口径） */
  private async assertStaffVisible(articleId: string) {
    const article = await this.prisma.article.findFirst({
      where: staffVisibleWhere({ id: articleId }),
      select: { id: true },
    });
    if (!article) throw new NotFoundException('资讯不存在');
  }
}
