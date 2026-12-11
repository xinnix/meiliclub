import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { CurrentUser } from '../../auth/decorators/decorators';
import { OptionalUserJwtAuthGuard } from '../../assistant/guards/optional-user-jwt.guard';
import { RecommendationService } from '../services/recommendation.service';

@Controller('products')
export class ProductController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly recommendationService: RecommendationService,
  ) {}

  @Get('active')
  async getActive() {
    const products = await this.prisma.product.findMany({
      where: { status: 'ACTIVE', deletedAt: null, marketingOnly: false },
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
        trialDays: true,
        stock: true,
      },
    });
    return { data: products };
  }

  /** 首页「今日为你选」:理由与选品同源(登录走个人化信号,匿名/关闸只出通用理由)。
   * 必须声明在 @Get(':slug') 之前——Nest 按声明顺序匹配,否则被 slug 路由吃掉。 */
  @Get('recommendations')
  @UseGuards(OptionalUserJwtAuthGuard)
  async getRecommendations(@CurrentUser() user?: { id: string; type: string }) {
    const userId = user?.type === 'user' ? user.id : null;
    const products = await this.recommendationService.getRecommendations(userId, 6);
    return { data: products };
  }

  @Get(':slug')
  async getBySlug(@Param('slug') slug: string) {
    const product = await this.prisma.product.findUnique({
      where: { slug, deletedAt: null },
    });
    if (!product) throw new NotFoundException('Product not found');
    return { data: product };
  }
}
