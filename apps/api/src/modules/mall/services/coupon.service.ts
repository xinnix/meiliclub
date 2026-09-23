import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';

/**
 * 兑换卡核销（M4）：客户在落地页查看详情 + 确认兑换。
 * 兑换 = 原子抢占券实例（防重复/防过期）+ 绑定小程序用户 + OneID 仅空写反写 + 建 0 元订单。
 */
@Injectable()
export class CouponService {
  private readonly logger = new Logger(CouponService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orderNoService: OrderNoService,
  ) {}

  /** 券详情（落地页渲染用）；ISSUED 但已过期的顺手物化为 EXPIRED */
  async getByToken(token: string) {
    const coupon = await this.prisma.coupon.findUnique({
      where: { token },
      include: {
        template: {
          include: {
            product: { select: { id: true, name: true, priceFen: true, coverImage: true } },
          },
        },
        order: { select: { orderNo: true, status: true } },
      },
    });
    if (!coupon) throw new NotFoundException('兑换卡不存在');
    if (coupon.status === 'ISSUED' && coupon.expireAt.getTime() < Date.now()) {
      await this.prisma.coupon.updateMany({
        where: { id: coupon.id, status: 'ISSUED' },
        data: { status: 'EXPIRED' },
      });
      return { ...coupon, status: 'EXPIRED' as const };
    }
    return coupon;
  }

  /** 确认兑换：建 0 元订单（PAID），同时绑定用户身份并反写 OneID */
  async redeem(token: string, userId: string, addressId: string) {
    const address = await this.prisma.address.findFirst({
      where: { id: addressId, userId, deletedAt: null },
    });
    if (!address) throw new BadRequestException('收货地址不存在');

    const coupon = await this.prisma.coupon.findUnique({
      where: { token },
      include: { template: { include: { product: true } } },
    });
    if (!coupon) throw new NotFoundException('兑换卡不存在');
    if (coupon.template.deletedAt || coupon.template.product.status !== 'ACTIVE') {
      throw new BadRequestException('兑换卡对应的商品已下架，请联系客服');
    }

    const now = new Date();
    const orderNo = await this.orderNoService.generate();

    return this.prisma.$transaction(async (tx) => {
      // ① 原子抢占：防重复兑换 + 防过期兑换
      const claim = await tx.coupon.updateMany({
        where: { id: coupon.id, status: 'ISSUED', expireAt: { gt: now } },
        data: { status: 'REDEEMED', claimedUserId: userId, redeemedAt: now },
      });
      if (claim.count === 0) {
        const fresh = await tx.coupon.findUnique({
          where: { id: coupon.id },
          select: { status: true },
        });
        throw new BadRequestException(
          fresh?.status === 'REDEEMED' ? '该兑换卡已被使用' : '该兑换卡已过期',
        );
      }

      // ② 建 0 元订单（仿 gift.redeem：跳过支付链路，直接 PAID 进发货流）
      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'COUPON_REDEEM',
          couponId: coupon.id,
          contactId: coupon.contactId,
          userId,
          productId: coupon.template.productId,
          quantity: 1,
          unitPriceFen: 0,
          totalAmountFen: 0,
          status: 'PAID',
          paidAt: now,
          addressSnapshot: {
            receiver: address.receiver,
            phone: address.phone,
            province: address.province,
            city: address.city,
            district: address.district,
            detail: address.detail,
          },
          metadata: {
            couponToken: coupon.token,
            couponName: coupon.template.name,
            redeemSource: 'coupon',
          },
        },
      });

      // ③ OneID 订单归并：仅空写（仿 mall.claimOrder）
      await tx.contact.updateMany({
        where: { id: coupon.contactId, userId: null },
        data: { userId },
      });

      this.logger.log(
        `兑换卡核销: token=${coupon.token.slice(0, 8)}... user=${userId} order=${orderNo}`,
      );
      return { orderNo, orderId: order.id };
    });
  }
}
