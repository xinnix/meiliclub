import { z } from 'zod';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AgentToolDef } from './types';
import { EXCLUDE_DISPLAY_ONLY_PRODUCTS } from '../../product/services/display-only.util';

/** 商品查询工具组（只读直查 prisma，不走 publicProcedure 先例） */
export function createProductTools(prisma: PrismaService): AgentToolDef[] {
  return [
    {
      name: 'search_products',
      label: '搜索商品',
      platform: 'meiliclub',
      description:
        '按关键词搜索商品（匹配名称/类目），返回在售与草稿商品的价格、状态、库存信息。回答「我们有哪些产品」「XX 产品的价格」用这个。',
      inputSchema: z.object({
        keyword: z.string().min(1).describe('搜索关键词（商品名称或类目）'),
        limit: z.number().int().optional().describe('返回条数，默认 10，最大 20'),
      }),
      execute: async (args) => {
        const input = z
          .object({ keyword: z.string().min(1), limit: z.number().int().optional() })
          .parse(args);
        const take = Math.min(20, Math.max(1, input.limit ?? 10));
        const products = await prisma.product.findMany({
          where: {
            OR: [{ name: { contains: input.keyword } }, { category: { contains: input.keyword } }],
            AND: [EXCLUDE_DISPLAY_ONLY_PRODUCTS], // 门店产品仅展示不进顾客侧搜索（KF/问小芬）；详情页 slug 直达不受影响
            marketingOnly: false, // 营销辅助品不进顾客侧搜索（KF/问小芬）；详情页 slug 直达不受影响
          },
          select: {
            id: true,
            name: true,
            category: true,
            priceFen: true,
            originalPriceFen: true,
            status: true,
            createdAt: true,
          },
          take,
          orderBy: { createdAt: 'desc' },
        });
        return {
          total: products.length,
          items: products.map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category,
            price: { fen: p.priceFen, yuan: (p.priceFen / 100).toFixed(2) },
            originalPrice: p.originalPriceFen
              ? { fen: p.originalPriceFen, yuan: (p.originalPriceFen / 100).toFixed(2) }
              : null,
            status: p.status,
          })),
        };
      },
    },
  ];
}
