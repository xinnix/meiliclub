import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';
import { SettingsService } from '../../settings/settings.service';
import { STORE_VISIT_CODE_SECRET_KEY, createStoreVisitToken } from '@meiliclub/shared';
import { DISPLAY_ONLY_REJECT_MESSAGE } from '../../product/services/display-only.util';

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
    private readonly settings: SettingsService,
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

  /**
   * 我的券列表：营销自动发放归属（user_id）+ 领取/兑换绑定（claimed_user_id）并集。
   * 兑换卡行为不变；到店券（kind=STORE_VISIT）额外带到店单信息与券码 token。
   */
  async listForUser(userId: string) {
    const coupons = await this.prisma.coupon.findMany({
      where: {
        OR: [{ userId }, { claimedUserId: userId }],
        // 券是审计记录不设软删；模板已删仍展示（历史资产），只挂商品名图
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        template: {
          include: { product: { select: { name: true, coverImage: true } } },
        },
        order: { select: { orderNo: true, status: true } },
      },
    });

    // 到店券的到店单走 discountCouponId（couponId 专指兑换卡单，不复用）
    const storeVisitCouponIds = coupons
      .filter((c) => c.template.kind === 'STORE_VISIT')
      .map((c) => c.id);
    const storeOrders = storeVisitCouponIds.length
      ? await this.prisma.order.findMany({
          where: { discountCouponId: { in: storeVisitCouponIds } },
          select: {
            id: true,
            orderNo: true,
            status: true,
            discountCouponId: true,
            storeId: true,
            originalAmountFen: true,
            expireAt: true,
            store: { select: { name: true } },
          },
        })
      : [];
    const orderByCoupon = new Map(storeOrders.map((o) => [o.discountCouponId as string, o]));
    const secret = this.settings.get(STORE_VISIT_CODE_SECRET_KEY);

    const now = Date.now();
    return Promise.all(
      coupons.map(async (c) => {
        // ISSUED 但已过期的顺手物化（对齐 getByToken）
        const expired = c.status === 'ISSUED' && c.expireAt.getTime() < now;
        if (expired) {
          void this.prisma.coupon
            .updateMany({ where: { id: c.id, status: 'ISSUED' }, data: { status: 'EXPIRED' } })
            .catch(() => undefined);
        }
        const status = expired ? ('EXPIRED' as const) : c.status;

        const order = orderByCoupon.get(c.id) ?? null;
        const storeVisit =
          c.template.kind === 'STORE_VISIT'
            ? {
                code: order && secret ? await createStoreVisitToken(secret, order.orderNo) : null,
                orderId: order?.id ?? null,
                orderNo: order?.orderNo ?? null,
                orderStatus: order?.status ?? null,
                storeId: order?.storeId ?? null,
                storeName: order?.store?.name ?? null,
                originalAmountFen: order?.originalAmountFen ?? null,
                expireAt: c.expireAt.toISOString(),
              }
            : null;

        return {
          id: c.id,
          token: c.token,
          kind: c.template.kind,
          status,
          issuedVia: c.issuedVia,
          expireAt: c.expireAt.toISOString(),
          redeemedAt: c.redeemedAt?.toISOString() ?? null,
          couponName: c.template.name,
          productName: c.template.product?.name ?? null,
          coverImage: c.template.product?.coverImage ?? null,
          order: c.order ?? null,
          storeVisit,
        };
      }),
    );
  }

  /** 确认兑换：建 0 元订单（PAID），同时绑定用户身份并反写 OneID */
  async redeem(token: string, userId: string, addressId: string) {
    const address = await this.prisma.address.findFirst({
      where: { id: addressId, userId, deletedAt: null },
    });
    if (!address) throw new BadRequestException('收货地址不存在');

    const coupon = await this.prisma.coupon.findUnique({
      where: { token },
      include: {
        template: {
          include: {
            product: { include: { categoryRef: { select: { displayOnly: true } } } },
          },
        },
      },
    });
    if (!coupon) throw new NotFoundException('兑换卡不存在');
    // MARKETING 自动发放的券锁归属：仅归属本人可兑（SIDEBAR 发卡保持凭 token 兑换的宽松模型）
    if (coupon.userId && coupon.userId !== userId) {
      throw new ForbiddenException('该兑换卡不属于当前用户');
    }
    if (coupon.template.deletedAt || coupon.template.product.status !== 'ACTIVE') {
      throw new BadRequestException('兑换卡对应的商品已下架，请联系客服');
    }
    if (coupon.template.product.categoryRef?.displayOnly) {
      throw new BadRequestException(DISPLAY_ONLY_REJECT_MESSAGE);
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

      // ③ OneID 订单归并：仅空写（仿 mall.claimOrder；MARKETING 发放无 Contact 跳过）
      if (coupon.contactId) {
        await tx.contact.updateMany({
          where: { id: coupon.contactId, userId: null },
          data: { userId },
        });
      }

      this.logger.log(
        `兑换卡核销: token=${coupon.token.slice(0, 8)}... user=${userId} order=${orderNo}`,
      );
      return { orderNo, orderId: order.id };
    });
  }
}
