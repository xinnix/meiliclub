import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type { ArticleCommentListQuery } from '@meiliclub/shared';
import { KfComplianceService } from '../../conversation/services/kf-compliance.service';
import { PrismaService } from '../../../prisma/prisma.service';

/** 顾客可见受众（与公开文章端点同口径）：STAFF-only 文章顾客不可见不可评 */
const CUSTOMER_VISIBLE_AUDIENCES = ['CUSTOMER', 'BOTH'] as const;

/** 公开评论出参（不含 authorId：评论作者是隐私面，公开语义只给昵称/角色/门店快照） */
const PUBLIC_COMMENT_SELECT = {
  id: true,
  authorType: true,
  authorName: true,
  authorRole: true,
  storeName: true,
  content: true,
  likesCount: true,
  createdAt: true,
} satisfies Prisma.ArticleCommentSelect;

function customerVisibleWhere(extra: Prisma.ArticleWhereInput = {}): Prisma.ArticleWhereInput {
  return {
    status: 'PUBLISHED',
    deletedAt: null,
    audience: { in: [...CUSTOMER_VISIBLE_AUDIENCES] },
    ...extra,
  };
}

/**
 * 顾客端资讯评论（M5-N2，2026-12-08 拍板顾客也开放评论点赞）：
 * - 列表公开只读（无鉴权）：VISIBLE 评论（顾客+员工+官方回复），时间正序，分页；
 * - 顾客评论挂顾客会话（JwtAuthGuard 在 controller）：过违禁词（命中 422 不落库），
 *   先发后审（VISIBLE 即显，admin 可下架）；
 * - 点赞幂等开关，USER 身份与员工 STAFF 身份分键计数互不串。
 */
@Injectable()
export class ArticleCommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly compliance: KfComplianceService,
  ) {}

  /** 公开评论列表：文章须顾客可见（否则 404，不泄露存在性）；HIDDEN/软删评论不出 */
  async listComments(articleId: string, query: ArticleCommentListQuery) {
    await this.assertCustomerVisibleArticle(articleId);
    const where: Prisma.ArticleCommentWhereInput = {
      articleId,
      status: 'VISIBLE',
      deletedAt: null,
    };
    const skip = (query.page - 1) * query.pageSize;
    const [items, total] = await Promise.all([
      this.prisma.articleComment.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip,
        take: query.pageSize,
        select: PUBLIC_COMMENT_SELECT,
      }),
      this.prisma.articleComment.count({ where }),
    ]);
    return {
      data: items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  /**
   * 顾客留言：违禁词命中 422（复用 KF 合规词表 checkWords，留言红线不过开关）→
   * 落库 authorType=USER，authorName=顾客昵称（无昵称退用户名/「用户」），先发后审。
   */
  async addComment(userId: string, articleId: string, content: string) {
    await this.assertCustomerVisibleArticle(articleId);
    const result = this.compliance.checkWords(content);
    // strictNullChecks=false 下判别联合不做真值守窄，用 ok === false 显式判别（content-task 先例）
    if (result.ok === false) {
      throw new UnprocessableEntityException(
        `评论未通过合规校验，请修改后重试（命中禁用词：${result.words.join('、')}）`,
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { nickname: true, username: true },
    });
    const comment = await this.prisma.articleComment.create({
      data: {
        articleId,
        authorType: 'USER',
        authorId: userId,
        authorName: user?.nickname || user?.username || '用户',
        content,
        status: 'VISIBLE',
      },
      select: PUBLIC_COMMENT_SELECT,
    });
    return { ...comment, myLiked: false };
  }

  /** 顾客点赞开关：对象须挂在顾客可见文章上；唯一键 (commentId, USER, userId) 防重 */
  async toggleCommentLike(userId: string, commentId: string) {
    const comment = await this.prisma.articleComment.findFirst({
      where: {
        id: commentId,
        deletedAt: null,
        status: 'VISIBLE',
        article: customerVisibleWhere(),
      },
      select: { id: true, likesCount: true },
    });
    if (!comment) throw new NotFoundException('评论不存在');

    const existing = await this.prisma.articleCommentLike.findUnique({
      where: {
        commentId_identityType_identityId: { commentId, identityType: 'USER', identityId: userId },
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
          data: { commentId, identityType: 'USER', identityId: userId },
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

  private async assertCustomerVisibleArticle(articleId: string) {
    const article = await this.prisma.article.findFirst({
      where: customerVisibleWhere({ id: articleId }),
      select: { id: true },
    });
    if (!article) throw new NotFoundException('文章不存在');
  }
}
