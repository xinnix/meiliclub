import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';
import { resolveOrderAttributionSnapshot } from '../../../common/order-attribution.helper';
import { SettingsService } from '../../settings/settings.service';
import { STORE_VISIT_CODE_SECRET_KEY, createStoreVisitToken } from '@meiliclub/shared';
import { DISPLAY_ONLY_REJECT_MESSAGE } from '../../product/services/display-only.util';
import { parseStringIdList } from '../../product/services/coupon-discount.util';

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
   * - REDEEM 兑换卡：维持原行为
   * - STORE_VISIT 到店券：带到店单信息与券码（未选店时 orderId/code 为 null）+ 服务/门店范围元数据
   * - MALL_DISCOUNT 商城抵扣券：带适用范围文案、首商品 slug、门槛与抵扣额
   */
  async listForUser(userId: string) {
    const coupons = await this.prisma.coupon.findMany({
      where: {
        OR: [{ userId }, { claimedUserId: userId }],
        // 券是审计记录不设软删；模板已删仍展示（历史资产），只挂商品名图
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        template: {
          include: {
            product: { select: { id: true, name: true, slug: true, coverImage: true } },
            serviceItem: { select: { id: true, name: true, coverImage: true } },
          },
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
          where: {
            discountCouponId: { in: storeVisitCouponIds },
            source: 'STORE_COUPON',
            status: { not: 'CANCELLED' },
          },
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
          orderBy: { createdAt: 'desc' },
        })
      : [];
    const orderByCoupon = new Map<string, (typeof storeOrders)[number]>();
    for (const o of storeOrders) {
      if (o.discountCouponId && !orderByCoupon.has(o.discountCouponId)) {
        orderByCoupon.set(o.discountCouponId, o);
      }
    }

    // 批量解析 MALL_DISCOUNT 适用范围（商品/分类名与首个可用商品 slug）
    const discountProductIds = new Set<string>();
    const discountCategoryIds = new Set<string>();
    for (const c of coupons) {
      if (c.template.kind !== 'MALL_DISCOUNT') continue;
      const ids = parseStringIdList(c.template.applyScopeIds);
      if (c.template.applyScopeType === 'PRODUCT') ids.forEach((id) => discountProductIds.add(id));
      if (c.template.applyScopeType === 'CATEGORY')
        ids.forEach((id) => discountCategoryIds.add(id));
    }

    const [scopeProducts, scopeCategories] = await Promise.all([
      discountProductIds.size
        ? this.prisma.product.findMany({
            where: { id: { in: [...discountProductIds] }, deletedAt: null },
            select: { id: true, name: true, slug: true, coverImage: true, status: true },
          })
        : Promise.resolve([]),
      discountCategoryIds.size
        ? this.prisma.productCategory.findMany({
            where: { id: { in: [...discountCategoryIds] }, deletedAt: null },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    const productById = new Map(scopeProducts.map((p) => [p.id, p]));
    const categoryById = new Map(scopeCategories.map((cat) => [cat.id, cat]));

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
                originalAmountFen: order?.originalAmountFen ?? c.template.displayPriceFen ?? null,
                expireAt: c.expireAt.toISOString(),
                serviceItemId: c.template.serviceItemId ?? null,
                storeScopeType: c.template.storeScopeType,
                storeScopeIds: parseStringIdList(c.template.storeScopeIds),
              }
            : null;

        let applyScopeSummary: string | null = null;
        let firstProductSlug: string | null = null;
        let coverImage =
          c.template.product?.coverImage ?? c.template.serviceItem?.coverImage ?? null;
        const applyScopeIds = parseStringIdList(c.template.applyScopeIds);

        if (c.template.kind === 'MALL_DISCOUNT') {
          if (c.template.applyScopeType === 'ALL') {
            applyScopeSummary = '全场商品可用';
          } else if (c.template.applyScopeType === 'CATEGORY') {
            const names = applyScopeIds
              .map((id) => categoryById.get(id)?.name)
              .filter((n): n is string => Boolean(n));
            applyScopeSummary =
              names.length > 0
                ? `限「${names.slice(0, 2).join('、')}${names.length > 2 ? ` 等${names.length}类` : ''}」可用`
                : '指定分类商品可用';
          } else {
            const matched = applyScopeIds
              .map((id) => productById.get(id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p));
            const activeFirst = matched.find((p) => p.status === 'ACTIVE') ?? matched[0];
            firstProductSlug = activeFirst?.slug ?? null;
            if (!coverImage && activeFirst?.coverImage) coverImage = activeFirst.coverImage;
            applyScopeSummary =
              matched.length === 1
                ? `限「${matched[0].name}」可用`
                : matched.length > 1
                  ? `限「${matched[0].name}」等 ${matched.length} 款商品可用`
                  : '指定商品可用';
          }
        }

        return {
          id: c.id,
          token: c.token,
          templateId: c.templateId,
          kind: c.template.kind,
          status,
          issuedVia: c.issuedVia,
          expireAt: c.expireAt.toISOString(),
          validStartAt: c.template.validStartAt?.toISOString() ?? null,
          redeemedAt: c.redeemedAt?.toISOString() ?? null,
          couponName: c.template.name,
          productName: c.template.product?.name ?? c.template.serviceItem?.name ?? null,
          coverImage,
          displayPriceFen: c.template.displayPriceFen,
          minOrderFen: c.template.minOrderFen,
          discountFen: c.template.discountFen,
          applyScopeType: c.template.applyScopeType,
          applyScopeIds,
          applyScopeSummary,
          firstProductSlug,
          serviceItemId: c.template.serviceItemId ?? null,
          storeScopeType: c.template.storeScopeType,
          storeScopeIds: parseStringIdList(c.template.storeScopeIds),
          order: c.order ?? null,
          storeVisit,
        };
      }),
    );
  }

  /** 确认兑换：建 0 元订单（PAID），同时扣库存、写 OrderItem、归属快照并反写 OneID */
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
    if (coupon.template.kind !== 'REDEEM') {
      throw new BadRequestException('该券不是兑换卡，请在对应页面使用');
    }
    // MARKETING 自动发放的券锁归属：仅归属本人可兑（SIDEBAR 发卡保持凭 token 兑换的宽松模型）
    if (coupon.userId && coupon.userId !== userId) {
      throw new ForbiddenException('该兑换卡不属于当前用户');
    }
    if (
      coupon.template.deletedAt ||
      !coupon.template.product ||
      coupon.template.product.status !== 'ACTIVE'
    ) {
      throw new BadRequestException('兑换卡对应的商品已下架，请联系客服');
    }
    if (coupon.template.product.categoryRef?.displayOnly) {
      throw new BadRequestException(DISPLAY_ONLY_REJECT_MESSAGE);
    }

    const product = coupon.template.product;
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

      // ② 库存预扣（配置了数字库存的商品防超卖；stock=null 不限库存）
      let reservedInfo: { beforeStock: number; afterStock: number } | null = null;
      if (product.stock != null) {
        const hit = await tx.product.updateMany({
          where: { id: product.id, stock: { gte: 1 } },
          data: { stock: { decrement: 1 } },
        });
        if (hit.count === 0) {
          throw new BadRequestException(`商品「${product.name}」库存不足`);
        }
        const afterRow = await tx.product.findUnique({
          where: { id: product.id },
          select: { stock: true },
        });
        const afterStock = typeof afterRow?.stock === 'number' ? afterRow.stock : product.stock - 1;
        reservedInfo = { beforeStock: afterStock + 1, afterStock };
      }

      // ③ 归属快照（若存在门店/美容师绑定一并落账）
      const attribution = await resolveOrderAttributionSnapshot(tx, {
        userId,
        contactId: coupon.contactId,
      });

      // ④ 建 0 元订单 + OrderItem + 库存流水
      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'COUPON_REDEEM',
          couponId: coupon.id,
          contactId: coupon.contactId,
          userId,
          productId: product.id,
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
          ...attribution,
        },
      });

      await tx.orderItem?.create?.({
        data: {
          orderId: order.id,
          productId: product.id,
          quantity: 1,
          unitPriceFen: 0,
          totalAmountFen: 0,
          stockReserved: product.stock != null,
        },
      });

      if (reservedInfo) {
        await tx.productStockLog?.create?.({
          data: {
            productId: product.id,
            type: 'RESERVE',
            delta: -1,
            beforeStock: reservedInfo.beforeStock,
            afterStock: reservedInfo.afterStock,
            orderId: order.id,
            orderNo,
            reason: '兑换卡核销预扣',
          },
        });
      }

      // ⑤ OneID 订单归并：仅空写（仿 mall.claimOrder；MARKETING 发放无 Contact 跳过）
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
