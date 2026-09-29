import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

@Controller('products')
export class ProductController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('active')
  async getActive() {
    const products = await this.prisma.product.findMany({
      where: { status: 'ACTIVE', deletedAt: null },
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
      },
    });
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
