import { Injectable } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class ProductService extends BaseService<'product'> {
  constructor(prisma: PrismaService) {
    super(prisma, 'product');
  }

  async findBySlug(slug: string) {
    return this.model.findUnique({ where: { slug } });
  }

  /**
   * 在售商品目录（默认排除营销辅助品 marketingOnly——顾客侧浏览入口不展示）。
   * 员工侧（企微 sidebar copilot 话术）需要营销辅助品时传 { includeMarketingOnly: true }。
   */
  async findActive(opts: { includeMarketingOnly?: boolean } = {}) {
    return this.model.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        ...(opts.includeMarketingOnly ? {} : { marketingOnly: false }),
      },
      orderBy: { sort: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        shortDescription: true,
        coverImage: true,
        priceFen: true,
        originalPriceFen: true,
        billingCycle: true,
        features: true,
        category: true,
        categoryId: true,
        trialDays: true,
      },
    });
  }

  formatForPrompt(products: any[]): string {
    if (!products.length) return '（暂无可用产品）';
    return products
      .map(
        (p) =>
          `- ${p.slug}: "${p.name}"（类目：${p.category || '未分类'}）- ${p.shortDescription || ''} 价格：${(p.priceFen / 100).toFixed(2)}元。${Array.isArray(p.features) ? '特点：' + (p.features as string[]).join('、') + '。' : ''}`,
      )
      .join('\n');
  }
}
