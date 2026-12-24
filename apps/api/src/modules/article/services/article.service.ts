import { Injectable } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';

/** 顾客端可见受众（M5-N1）：STAFF-only 文章对公开端不可见 */
const CUSTOMER_VISIBLE_AUDIENCES = ['CUSTOMER', 'BOTH'] as const;

@Injectable()
export class ArticleService extends BaseService<'article'> {
  constructor(prisma: PrismaService) {
    super(prisma, 'article');
  }

  /** 已发布文章列表（小程序公开读；置顶优先 → sort → 发布时间倒序；不含 content） */
  async listPublished(limit = 20) {
    return this.model.findMany({
      where: {
        status: 'PUBLISHED',
        deletedAt: null,
        audience: { in: [...CUSTOMER_VISIBLE_AUDIENCES] },
      },
      orderBy: [{ isPinned: 'desc' }, { sort: 'asc' }, { publishedAt: 'desc' }],
      take: limit,
      select: {
        id: true,
        title: true,
        summary: true,
        coverImage: true,
        category: true,
        isPinned: true,
        isPopup: true,
        displayType: true,
        publishedAt: true,
        viewCount: true,
      },
    });
  }

  /** 已发布文章详情（未发布/已下线/已删/非顾客受众一律 404），命中后浏览量自增 */
  async getPublishedById(id: string) {
    const article = await this.model.findFirst({
      where: {
        id,
        status: 'PUBLISHED',
        deletedAt: null,
        audience: { in: [...CUSTOMER_VISIBLE_AUDIENCES] },
      },
    });
    if (!article) return null;
    await this.model.update({
      where: { id },
      data: { viewCount: { increment: 1 } },
    });
    return article;
  }
}
