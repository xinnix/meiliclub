import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type { StaffInfoListQuery } from '@meiliclub/shared';
import { KfComplianceService } from '../../conversation/services/kf-compliance.service';
import { PrismaService } from '../../../prisma/prisma.service';
import type { StaffIdentity } from '../staff.tokens';
import { StaffInfoSummaryService } from './staff-info-summary.service';

/** 员工可见受众（M5-N1）：CUSTOMER-only 文章对员工端不可见 */
const STAFF_VISIBLE_AUDIENCES = ['STAFF', 'BOTH'] as const;

/** 详情/列表拉评论的统一出参形状（不含 authorId，公开语义一致） */
const COMMENT_SELECT = {
  id: true,
  authorType: true,
  authorName: true,
  authorRole: true,
  storeName: true,
  content: true,
  likesCount: true,
  createdAt: true,
} satisfies Prisma.ArticleCommentSelect;

/** 详情可见评论上限（防超长文章评论区拖垮详情响应；正常量级远低于此） */
const DETAIL_COMMENTS_TAKE = 200;

const INFO_LIST_SELECT = {
  id: true,
  title: true,
  summary: true,
  coverImage: true,
  category: true,
  isPinned: true,
  viewCount: true,
  publishedAt: true,
  aiSummary: true,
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

/** 列表/详情通用：aiSummary.points[0] 顶位（N1 是 summary 顶位，N2 起总结优先） */
function aiOneLineOf(aiSummary: unknown, summary: string | null): string | null {
  const points = (aiSummary as { points?: unknown } | null)?.points;
  return Array.isArray(points) && typeof points[0] === 'string' ? points[0] : (summary ?? null);
}

/**
 * 员工端资讯面（方案 §五 5.2 / M5-N1 + M5-N2）：
 * GET /api/staff/info（列表）、/info/unread-count、POST /info/:id/read、/info/read-all、
 * GET /info/:id（详情+评论+aiSummary）、POST /info/:id/summary（懒生成）、
 * POST /info/:id/comments（留言，过违禁词）、POST /comments/:id/like（有帮助，幂等）。
 * 已读落 staff_article_reads（(articleId, staffAccountId) 唯一 = 幂等边界）。
 * 顾客可见性过滤在 ArticleService（公开 REST），本服务只管员工可见面。
 */
@Injectable()
export class StaffInfoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly compliance: KfComplianceService,
    private readonly summary: StaffInfoSummaryService,
  ) {}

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
    const counts = await this.visibleCommentCounts(items.map((a) => a.id));
    const data = items.map((a) => ({
      ...a,
      unread: !readIds.has(a.id),
      commentsCount: counts.get(a.id) ?? 0,
      aiOneLine: aiOneLineOf(a.aiSummary, a.summary),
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

  /**
   * 详情全文 + 已读标 + aiSummary（无缓存返回 null，前端再调 summary）+
   * comments（VISIBLE 含官方回复，时间正序）+ 每条 myLiked（本员工已赞标）。
   */
  async getDetail(staff: StaffIdentity, articleId: string) {
    const article = await this.prisma.article.findFirst({
      where: staffVisibleWhere({ id: articleId }),
    });
    if (!article) throw new NotFoundException('资讯不存在');
    const [read, comments, likes] = await Promise.all([
      this.prisma.staffArticleRead.findUnique({
        where: { articleId_staffAccountId: { articleId, staffAccountId: staff.accountId } },
        select: { readAt: true },
      }),
      this.prisma.articleComment.findMany({
        where: this.visibleCommentWhere(articleId),
        orderBy: { createdAt: 'asc' },
        take: DETAIL_COMMENTS_TAKE,
        select: COMMENT_SELECT,
      }),
      this.prisma.articleCommentLike.findMany({
        where: { identityType: 'STAFF', identityId: staff.accountId, comment: { articleId } },
        select: { commentId: true },
      }),
    ]);
    const likedIds = new Set(likes.map((l) => l.commentId));
    return {
      ...article,
      read: !!read,
      comments: comments.map((c) => ({ ...c, myLiked: likedIds.has(c.id) })),
    };
  }

  /** AI 总结：有缓存直接返回；无缓存懒生成（失败 503 + 不写缓存，前端提示以原文为准） */
  async getOrCreateSummary(staff: StaffIdentity, articleId: string) {
    const article = await this.prisma.article.findFirst({
      where: staffVisibleWhere({ id: articleId }),
      select: { id: true, title: true, content: true, category: true, aiSummary: true },
    });
    if (!article) throw new NotFoundException('资讯不存在');
    if (article.aiSummary) return { aiSummary: article.aiSummary, cached: true };
    return { aiSummary: await this.summary.generate(staff, article), cached: false };
  }

  /**
   * 员工留言（方案 §五 5.2）：过违禁词（命中 422 + 命中词提示）→ 落库 authorType=STAFF，
   * authorName/authorRole/storeName 从影子账户快照；先发后审（VISIBLE 即显，admin 可下架）。
   */
  async addComment(staff: StaffIdentity, articleId: string, content: string) {
    await this.assertStaffVisible(articleId);
    this.assertContentCompliant(content);

    const account = await this.prisma.staffAccount.findUnique({
      where: { id: staff.accountId },
      select: { name: true, roles: true, dealerName: true },
    });
    const roles = Array.isArray(account?.roles) ? (account?.roles as string[]) : [];
    const comment = await this.prisma.articleComment.create({
      data: {
        articleId,
        authorType: 'STAFF',
        authorId: staff.accountId,
        authorName: account?.name ?? staff.name,
        authorRole: roles[0] ?? staff.scope,
        storeName: account?.dealerName ?? null,
        content,
        status: 'VISIBLE',
      },
      select: COMMENT_SELECT,
    });
    return { ...comment, myLiked: false };
  }

  /**
   * 「有帮助」点赞（幂等开关）：已赞再调 = 取消（删行 + likesCount 回减）。
   * 点赞对象必须挂在员工可见文章上（CUSTOMER-only 文章的评论员工不可赞）；
   * STAFF 身份与顾客身份分键计数互不串（identityType 进唯一键）。
   */
  async toggleCommentLike(staff: StaffIdentity, commentId: string) {
    const comment = await this.loadVisibleComment(commentId);
    const existing = await this.prisma.articleCommentLike.findUnique({
      where: {
        commentId_identityType_identityId: {
          commentId,
          identityType: 'STAFF',
          identityId: staff.accountId,
        },
      },
      select: { id: true },
    });

    if (existing) {
      const [, updated] = await this.prisma.$transaction([
        this.prisma.articleCommentLike.delete({ where: { id: existing.id } }),
        this.prisma.articleComment.update({
          where: { id: commentId },
          data: { likesCount: { decrement: 1 } },
          select: { likesCount: true },
        }),
      ]);
      return { liked: false, likesCount: Math.max(0, updated.likesCount) };
    }

    try {
      const [, updated] = await this.prisma.$transaction([
        this.prisma.articleCommentLike.create({
          data: { commentId, identityType: 'STAFF', identityId: staff.accountId },
        }),
        this.prisma.articleComment.update({
          where: { id: commentId },
          data: { likesCount: { increment: 1 } },
          select: { likesCount: true },
        }),
      ]);
      return { liked: true, likesCount: updated.likesCount };
    } catch {
      // 并发双击撞唯一键 = 已赞：按当前计数返回（幂等）
      return { liked: true, likesCount: comment.likesCount };
    }
  }

  /** 员工可见性校验：越权/不存在的文章一律 404（不泄露存在性，同 staff-tasks 口径） */
  private async assertStaffVisible(articleId: string) {
    const article = await this.prisma.article.findFirst({
      where: staffVisibleWhere({ id: articleId }),
      select: { id: true },
    });
    if (!article) throw new NotFoundException('资讯不存在');
  }

  /**
   * 违禁词硬校验（复用 KF 合规词表 checkWords——纯词表无总开关；留言是红线不过开关，
   * 同 content-task 复用点）：命中 422 + 命中词提示，不落库。
   */
  private assertContentCompliant(content: string) {
    const result = this.compliance.checkWords(content);
    // strictNullChecks=false 下判别联合不做真值守窄，用 ok === false 显式判别（content-task 先例）
    if (result.ok === false) {
      throw new UnprocessableEntityException(
        `留言未通过合规校验，请修改后重试（命中禁用词：${result.words.join('、')}）`,
      );
    }
  }

  /** 点赞/可见评论装载：评论须 VISIBLE + 未删 + 挂在员工可见文章上（否则 404） */
  private async loadVisibleComment(commentId: string) {
    const comment = await this.prisma.articleComment.findFirst({
      where: { id: commentId, deletedAt: null, status: 'VISIBLE', article: staffVisibleWhere() },
    });
    if (!comment) throw new NotFoundException('评论不存在');
    return comment;
  }

  /** VISIBLE 评论 where（软删 + 下架都不显；官方回复是 ADMIN_OFFICIAL 行自然包含） */
  private visibleCommentWhere(articleId: string): Prisma.ArticleCommentWhereInput {
    return { articleId, status: 'VISIBLE', deletedAt: null };
  }

  /** 批量 VISIBLE 评论计数（列表 commentsCount；group 一次查询防 N+1） */
  private async visibleCommentCounts(articleIds: string[]): Promise<Map<string, number>> {
    if (articleIds.length === 0) return new Map();
    const grouped = await this.prisma.articleComment.groupBy({
      by: ['articleId'],
      where: { articleId: { in: articleIds }, status: 'VISIBLE', deletedAt: null },
      _count: { _all: true },
    });
    return new Map(grouped.map((g) => [g.articleId, g._count._all]));
  }
}
