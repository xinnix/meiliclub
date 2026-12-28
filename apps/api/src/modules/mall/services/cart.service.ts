import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../../prisma/prisma.service';
import { CartAddSchema, CartUpdateQuantitySchema } from '@meiliclub/shared';

/** 用户购物车商品行数上限（不同商品种数） */
const MAX_CART_ITEMS = 50;
/** 单项数量上限（与 shared CartAdd/CartUpdateQuantitySchema max 对齐） */
const MAX_ITEM_QUANTITY = 99;

function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new BadRequestException(
      path ? `${path}: ${issue.message}` : issue?.message || '参数错误',
    );
  }
  return result.data;
}

/**
 * 购物车（小程序端服务端存储）：同商品重复加购 → 数量累加（unique(userId, productId) upsert）。
 * 商品下架后购物车项保留（list 透出 product.status 供前端置灰），下单由 createMiniappOrder 的
 * ACTIVE 校验兜底。
 */
@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.cartItem.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            slug: true,
            coverImage: true,
            priceFen: true,
            status: true,
            stock: true,
          },
        },
      },
    });
  }

  async add(userId: string, dto: unknown) {
    const data = parseOrBadRequest(CartAddSchema, dto);

    const product = await this.prisma.product.findFirst({
      where: { id: data.productId, status: 'ACTIVE', deletedAt: null },
      select: { id: true, stock: true },
    });
    if (!product) throw new BadRequestException('商品不存在或已下架');
    if (product.stock === 0) throw new BadRequestException('商品已售罄');

    const existing = await this.prisma.cartItem.findUnique({
      where: { userId_productId: { userId, productId: data.productId } },
    });

    if (existing) {
      return this.prisma.cartItem.update({
        where: { id: existing.id },
        data: { quantity: Math.min(MAX_ITEM_QUANTITY, existing.quantity + data.quantity) },
      });
    }

    const count = await this.prisma.cartItem.count({ where: { userId } });
    if (count >= MAX_CART_ITEMS) throw new BadRequestException('购物车已满');

    return this.prisma.cartItem.create({
      data: { userId, productId: data.productId, quantity: data.quantity },
    });
  }

  async updateQuantity(userId: string, id: string, dto: unknown) {
    const data = parseOrBadRequest(CartUpdateQuantitySchema, dto);
    await this.ownItemOrThrow(userId, id);
    return this.prisma.cartItem.update({ where: { id }, data: { quantity: data.quantity } });
  }

  async remove(userId: string, id: string) {
    await this.ownItemOrThrow(userId, id);
    await this.prisma.cartItem.delete({ where: { id } });
    return { id };
  }

  async clear(userId: string) {
    const res = await this.prisma.cartItem.deleteMany({ where: { userId } });
    return { cleared: res.count };
  }

  /** 归属校验：只允许操作本人购物车项 */
  private async ownItemOrThrow(userId: string, id: string) {
    const item = await this.prisma.cartItem.findFirst({ where: { id, userId } });
    if (!item) throw new NotFoundException('购物车项不存在');
    return item;
  }
}
