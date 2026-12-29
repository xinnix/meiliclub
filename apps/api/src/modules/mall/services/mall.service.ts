import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  buildAttributionBackfillPatch,
  resolveOrderAttributionSnapshot,
  type OrderAttributionFields,
} from '../../../common/order-attribution.helper';
import { OrderService } from '../../product/services/order.service';
import { DISPLAY_ONLY_REJECT_MESSAGE } from '../../product/services/display-only.util';
import { WechatPayService } from '../../payment/services/wechat-pay.service';
import {
  decidePayeeSubMchid,
  findAttributionStore,
  normalizeRulePayeeType,
} from '../../payment/services/payee-routing';
import { ProfitSharingExecutionService } from '../../settlement/services/profit-sharing-execution.service';
import { SettingsService } from '../../settings/settings.service';
import {
  pickEffectiveRule,
  type ProfitSharingRuleLike,
} from '../../settlement/services/profit-sharing.engine';
import {
  CreateAddressSchema,
  CreateMiniappOrderSchema,
  CreateOrderRefundRequestSchema,
  OrderSourceSchema,
  OrderStatusSchema,
  PreviewOrderCouponsSchema,
  UpdateAddressSchema,
} from '@meiliclub/shared';
import { StoreCouponClaimService } from '../../channel/services/store-coupon-claim.service';
import {
  evaluateMallDiscountCoupon,
  parseStringIdList,
} from '../../product/services/coupon-discount.util';

const ORDERS_DEFAULT_PAGE_SIZE = 10;
const ORDERS_MAX_PAGE_SIZE = 50;

const PRODUCT_CARD_SELECT = {
  id: true,
  name: true,
  slug: true,
  coverImage: true,
} as const;

/** zod 校验失败 → 400，把第一条 issue 转成可读信息 */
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
 * 用户端商城服务：收货地址、订单查询、JSAPI 支付编排。
 * 建单委托 OrderService（地址快照/订单号/过期时间在那里统一处理）。
 * 数据隔离：所有查询以 userId 收敛，用户只能访问自己的地址与订单。
 */
@Injectable()
export class MallService {
  private readonly logger = new Logger(MallService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orderService: OrderService,
    private readonly wechatPayService: WechatPayService,
    @Optional()
    private readonly settings?: SettingsService,
    @Optional()
    private readonly profitSharingExecution?: ProfitSharingExecutionService,
    @Optional()
    private readonly storeCouponClaimService?: StoreCouponClaimService,
  ) {}

  /** 是否开启连锁品牌分账（默认 false = 普通服务商分账，单一下级收款子商户） */
  private isBrandSharingEnabled(): boolean {
    const fromExecution = this.profitSharingExecution?.isBrandSharingEnabled?.();
    if (typeof fromExecution === 'boolean') return fromExecution;
    const raw = this.settings?.get?.('WX_PAY_BRAND_SHARING_ENABLED');
    if (raw == null) return false;
    const v = String(raw).trim().toLowerCase();
    return v === 'true' || v === '1';
  }

  // ─── 收货地址 ────────────────────────────────────────────────

  listAddresses(userId: string) {
    return this.prisma.address.findMany({
      where: { userId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async createAddress(userId: string, dto: unknown) {
    const data = parseOrBadRequest(CreateAddressSchema, dto);

    if (data.isDefault) {
      await this.clearDefaultAddress(userId);
    }
    return this.prisma.address.create({ data: { ...data, userId } });
  }

  async updateAddress(userId: string, addressId: string, dto: unknown) {
    const data = parseOrBadRequest(UpdateAddressSchema, dto);
    const address = await this.ownAddressOrThrow(userId, addressId);

    if (data.isDefault) {
      await this.clearDefaultAddress(userId);
    }
    return this.prisma.address.update({ where: { id: address.id }, data });
  }

  async deleteAddress(userId: string, addressId: string) {
    const address = await this.ownAddressOrThrow(userId, addressId);

    await this.prisma.address.update({
      where: { id: address.id },
      data: { deletedAt: new Date(), isDefault: false },
    });
    return { id: addressId };
  }

  private async ownAddressOrThrow(userId: string, addressId: string) {
    const address = await this.prisma.address.findFirst({
      where: { id: addressId, userId, deletedAt: null },
    });
    if (!address) throw new NotFoundException('收货地址不存在');
    return address;
  }

  /** 换默认地址前先清掉旧的，保证默认地址唯一 */
  private clearDefaultAddress(userId: string) {
    return this.prisma.address.updateMany({
      where: { userId, isDefault: true, deletedAt: null },
      data: { isDefault: false },
    });
  }

  // ─── 订单 ────────────────────────────────────────────────────

  async createOrder(userId: string, dto: unknown) {
    const data = parseOrBadRequest(CreateMiniappOrderSchema, dto);

    try {
      return await this.orderService.createMiniappOrder({ userId, ...data });
    } catch (error: any) {
      // OrderService 抛的是业务校验错误（商品下架/地址无效/优惠券不可用），以 400 返回供前端提示
      throw new BadRequestException(error.message);
    }
  }

  /**
   * 下单可用商城抵扣券预览：
   * 返回当前用户券包中所有未过期 ISSUED 的 MALL_DISCOUNT 券，计算每张券的可用性、
   * 预计抵扣额与实付额，按可用优先 → 可抵扣额降序 → 即将过期优先排序，并给出默认推荐 bestCouponId。
   */
  async previewOrderCoupons(userId: string, dto: unknown) {
    const data = parseOrBadRequest(PreviewOrderCouponsSchema, dto);

    // 合并同商品并查出价格与分类（排除 displayOnly）
    const qtyByKey = new Map<string, number>();
    for (const item of data.items) {
      qtyByKey.set(item.productId, (qtyByKey.get(item.productId) ?? 0) + item.quantity);
    }
    const keys = [...qtyByKey.keys()];
    const products = await this.prisma.product.findMany({
      where: {
        OR: [{ id: { in: keys } }, { slug: { in: keys } }],
        status: 'ACTIVE',
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        priceFen: true,
        categoryId: true,
        categoryRef: { select: { displayOnly: true } },
      },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const bySlug = new Map(products.map((p) => [p.slug, p]));
    const lines: {
      product: {
        id: string;
        name: string;
        priceFen: number;
        categoryId: string | null;
        categoryRef: { displayOnly: boolean } | null;
      };
      quantity: number;
    }[] = [];

    for (const [key, quantity] of qtyByKey) {
      const product = byId.get(key) ?? bySlug.get(key);
      if (!product || product.categoryRef?.displayOnly) continue;
      const existing = lines.find((l) => l.product.id === product.id);
      if (existing) {
        existing.quantity += quantity;
      } else {
        lines.push({ product, quantity });
      }
    }

    const originalAmountFen = lines.reduce((sum, l) => sum + l.product.priceFen * l.quantity, 0);
    const now = new Date();

    const coupons = await this.prisma.coupon.findMany({
      where: {
        OR: [{ userId }, { claimedUserId: userId }],
        status: 'ISSUED',
        expireAt: { gt: now },
        template: { kind: 'MALL_DISCOUNT' },
      },
      include: {
        template: true,
      },
      orderBy: [{ expireAt: 'asc' }, { createdAt: 'desc' }],
      take: 50,
    });

    const evaluated = coupons.map((coupon) => {
      const res = evaluateMallDiscountCoupon({ coupon, lines, now });
      return {
        couponId: coupon.id,
        templateId: coupon.templateId,
        couponName: coupon.template.name,
        applyScopeType: coupon.template.applyScopeType,
        applyScopeIds: parseStringIdList(coupon.template.applyScopeIds),
        minOrderFen: coupon.template.minOrderFen,
        discountFen: coupon.template.discountFen,
        validStartAt: coupon.template.validStartAt?.toISOString() ?? null,
        expireAt: coupon.expireAt.toISOString(),
        usable: res.usable,
        unusableReason: res.unusableReason,
        originalAmountFen: res.originalAmountFen,
        eligibleAmountFen: res.eligibleAmountFen,
        estimatedDiscountFen: res.estimatedDiscountFen,
        finalAmountFen: res.finalAmountFen,
      };
    });

    evaluated.sort((a, b) => {
      if (a.usable !== b.usable) return a.usable ? -1 : 1;
      if (b.estimatedDiscountFen !== a.estimatedDiscountFen) {
        return b.estimatedDiscountFen - a.estimatedDiscountFen;
      }
      return new Date(a.expireAt).getTime() - new Date(b.expireAt).getTime();
    });

    const bestCouponId = evaluated.find((c) => c.usable)?.couponId ?? null;

    return {
      originalAmountFen,
      bestCouponId,
      coupons: evaluated,
    };
  }

  async listOrders(
    userId: string,
    query: { page?: string; limit?: string; status?: string; source?: string },
  ) {
    const page = Math.max(1, Number.parseInt(query.page || '', 10) || 1);
    const limit = Math.min(
      ORDERS_MAX_PAGE_SIZE,
      Math.max(1, Number.parseInt(query.limit || '', 10) || ORDERS_DEFAULT_PAGE_SIZE),
    );

    const status = query.status ? parseOrBadRequest(OrderStatusSchema, query.status) : undefined;
    const source = query.source ? parseOrBadRequest(OrderSourceSchema, query.source) : undefined;
    const where = { userId, ...(status ? { status } : {}), ...(source ? { source } : {}) };
    const [total, list] = await this.prisma.$transaction([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          product: { select: PRODUCT_CARD_SELECT },
          gift: { select: { id: true, name: true, coverImage: true } },
          items: {
            include: {
              product: {
                select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
              },
            },
          },
        },
      }),
    ]);

    // 带 data 字段 + 分页字段，由 TransformInterceptor 提升为顶层分页结构
    return {
      data: list,
      total,
      page,
      pageSize: limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getOrder(userId: string, orderNo: string) {
    const order = await this.prisma.order.findFirst({
      where: { orderNo, userId },
      include: {
        product: { select: PRODUCT_CARD_SELECT },
        gift: { select: { id: true, name: true, coverImage: true } },
        store: { select: { id: true, name: true, address: true } }, // 门店单「到店自提」展示
        items: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('订单不存在');

    // SHIPPED 单惰性同步微信侧状态（用户可能从微信服务消息确认收货，或被微信超时自动确认）
    if (order.status === 'SHIPPED') {
      const synced = await this.orderService.syncFromWechatIfNeeded(order.id);
      return { ...order, ...synced, product: order.product };
    }
    return order;
  }

  /** 用户确认收货：微信支付单经 get_order 复核后落地 COMPLETED（见 OrderService.confirmReceipt） */
  async confirmReceipt(userId: string, orderNo: string) {
    try {
      return await this.orderService.confirmReceipt(orderNo, userId);
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  /**
   * 用户取消订单：
   * - 未支付单（PENDING）：直接取消并回补库存 + 退回抵扣券；
   * - 未核销到店券单（STORE_COUPON + PAID）：取消到店单并将券退回「待选门店」态；
   * - 已核销到店券单拒绝撤销。
   */
  async cancelOrder(userId: string, orderNo: string, reason?: string) {
    const order = await this.prisma.order.findFirst({ where: { orderNo, userId } });
    if (!order) throw new NotFoundException('订单不存在');

    if (order.source === 'STORE_COUPON') {
      if (!this.storeCouponClaimService) {
        throw new BadRequestException('到店券取消服务暂不可用');
      }
      return this.storeCouponClaimService.cancelUnfulfilledOrder(
        order.id,
        reason || '用户取消选店，退回待选门店',
        { userId },
      );
    }

    try {
      return await this.orderService.cancelPendingOrderByUser(orderNo, userId, reason);
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  /** 用户提交售后/退款申请（PAID / SHIPPED / COMPLETED 非到店券单） */
  async submitRefundRequest(userId: string, orderNo: string, dto: unknown) {
    const data = parseOrBadRequest(CreateOrderRefundRequestSchema, dto);
    try {
      return await this.orderService.submitRefundRequest(orderNo, userId, data);
    } catch (error: any) {
      throw new BadRequestException(error.message);
    }
  }

  /**
   * 领取无主订单（KF 卡片落地场景）：KF 会话建的单只有 contactId，
   * 顾客点卡片进小程序登录后，把 PENDING 无主单绑定到当前用户，
   * 后续查单/支付走正常归属校验。已被领取的他人订单返回 403。
   */
  async claimOrder(userId: string, orderNo: string) {
    const order = await this.prisma.order.findUnique({
      where: { orderNo },
      include: {
        product: { select: PRODUCT_CARD_SELECT },
        items: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('订单不存在');

    if (order.userId === userId) return order;
    if (order.userId) throw new ForbiddenException('订单已被其他账号领取');
    if (order.status !== 'PENDING') {
      throw new BadRequestException(`订单状态为 ${order.status}，无法领取`);
    }

    // 条件更新防并发：两个用户同时扫码时只有一方领取成功（另一方 403，
    // 其后续支付会因归属校验失败被拒，避免互相覆盖）
    const claimed = await this.prisma.order.updateMany({
      where: { id: order.id, userId: null, status: 'PENDING' },
      data: { userId },
    });
    if (claimed.count === 0) throw new ForbiddenException('订单已被其他账号领取');

    // OneID 订单归并：同一张订单横跨两侧（contactId=企微/KF 侧，userId=小程序侧）
    // → 反写 Contact.userId 打通画像。仅空写（OneID 1:1，已有关联不覆盖）
    if (order.contactId) {
      await this.prisma.contact.updateMany({
        where: { id: order.contactId, userId: null },
        data: { userId },
      });
    }

    // 归属快照空写补全：无主 KF_SESSION 单补全四项；STORE 单保留下单时冻结的门店/经销商，仅空写补全美容师等缺失项
    let backfilled: Partial<OrderAttributionFields> = {};
    const hasMissingAttribution =
      order.attributionStoreId == null ||
      order.storeExternalId == null ||
      order.dealerExternalId == null ||
      order.beauticianExternalId == null;

    if (hasMissingAttribution) {
      try {
        const snapshot = await resolveOrderAttributionSnapshot(this.prisma, { userId });
        const patch = buildAttributionBackfillPatch(order, snapshot);
        if (Object.keys(patch).length > 0) {
          await this.prisma.order.update({
            where: { id: order.id },
            data: patch,
          });
          backfilled = patch;
        }
      } catch (error) {
        this.logger.warn(
          `claimOrder 补写归属快照失败（不阻塞认领）: orderNo=${orderNo}, userId=${userId}`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    return { ...order, userId, ...backfilled };
  }

  // ─── 支付 ────────────────────────────────────────────────────

  /**
   * JSAPI 预支付：校验订单归属与状态 → 取用户 openid → 微信下单 → 返回
   * uni.requestPayment 所需参数。实际入账由支付回调 markPaidByOrderNo 幂等完成。
   */
  async prepay(userId: string, orderNo: string) {
    const order = await this.prisma.order.findFirst({
      where: { orderNo, userId },
      include: {
        product: {
          select: {
            name: true,
            category: true,
            categoryId: true,
            categoryRef: { select: { displayOnly: true } },
          },
        },
        gift: { select: { name: true } },
        items: {
          include: {
            product: {
              select: {
                name: true,
                category: true,
                categoryId: true,
                categoryRef: { select: { displayOnly: true } },
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('订单不存在');
    if (order.status !== 'PENDING') {
      throw new BadRequestException(`订单状态为 ${order.status}，无法支付`);
    }
    if (order.totalAmountFen <= 0) {
      throw new BadRequestException('0 元订单无需发起微信支付');
    }
    if (order.expireAt && order.expireAt.getTime() < Date.now()) {
      throw new BadRequestException('订单已超时未支付，请重新下单');
    }
    // 门店产品仅展示：历史待支付单在预支付前兜底拦截（STORE 到店自提单除外）
    if (order.source !== 'STORE') {
      const displayOnlyProduct =
        order.product?.categoryRef?.displayOnly === true ||
        order.items?.some((i) => i.product?.categoryRef?.displayOnly === true);
      if (displayOnlyProduct) {
        throw new BadRequestException(DISPLAY_ONLY_REJECT_MESSAGE);
      }
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.openid) throw new BadRequestException('缺少微信 openid，无法发起支付');

    // 微信账单文案：多商品取首商品名 + 件数概要；积分换购单回落礼品名（product 为 null）
    const itemNames = order.items.map((i) => i.product?.name).filter((n): n is string => !!n);
    const description =
      itemNames.length > 1
        ? `${itemNames[0]} 等${itemNames.length}件商品`
        : (itemNames[0] ?? order.product?.name ?? order.gift?.name ?? '商品');

    // 分账冻结门禁：与引擎同一开关 PROFIT_SHARING_ENABLED（且必须 WX_PAY_MODE=partner）；
    // 仅需收款（非 0 元）订单传 settle_info.profit_sharing=true 并落 profitSharable=true
    const profitSharing =
      (this.profitSharingExecution?.isActive?.() ?? false) && order.totalAmountFen > 0;

    // 订单级收款方路由（规则驱动的「资金进入主体」）：沿用订单归属快照（不看后续 claim 覆盖）；
    // 按商品/类目命中当前生效分账规则的 payeeType：STORE 且归属独立主体门店走门店商户号；
    // BRAND / 未命中规则 / 非 partner / direct 一律品牌户（direct 模式不查规则、零变化）
    const activeSubMchid = this.wechatPayService.getActiveSubMchid?.() ?? null;
    const payMode = this.wechatPayService.getMode?.() ?? (activeSubMchid ? 'partner' : 'direct');
    let rulePayeeType: 'BRAND' | 'STORE' | null = null;
    if (payMode === 'partner') {
      try {
        const productId =
          (order as { productId?: string | null }).productId ?? order.items?.[0]?.productId ?? null;
        const productCategoryId =
          order.product?.categoryId ?? order.items?.[0]?.product?.categoryId ?? null;
        const productCategory =
          order.product?.category ?? order.items?.[0]?.product?.category ?? null;
        const rules = await this.prisma.profitSharingRule.findMany({ where: { enabled: true } });
        const hit = pickEffectiveRule(
          rules as unknown as ProfitSharingRuleLike[],
          productId,
          productCategory,
          new Date(),
          productCategoryId,
        );
        rulePayeeType = normalizeRulePayeeType(hit?.payeeType);
      } catch (err) {
        // 规则查询失败不阻塞支付：按未命中规则回落品牌户
        this.logger.warn(
          `分账规则查询失败（按品牌收款回落）: orderNo=${order.orderNo} ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        rulePayeeType = null;
      }
    }
    const attributionStoreKey = order.attributionStoreId ?? order.storeExternalId ?? null;
    const store =
      payMode === 'partner' && rulePayeeType === 'STORE' && attributionStoreKey != null
        ? await findAttributionStore(this.prisma, order)
        : null;
    const payee = decidePayeeSubMchid({
      payMode,
      brandSharingEnabled: this.isBrandSharingEnabled(),
      rulePayeeType,
      brandSubMchid: activeSubMchid,
      attributionStoreKey,
      store,
    });
    if (payee.logLevel === 'warn') {
      this.logger.warn(
        `订单收款方回落品牌商户号（告警）: orderNo=${order.orderNo} reason=${payee.reason} store=${order.attributionStoreId ?? order.storeExternalId ?? '无'}`,
      );
    } else if (payee.logLevel === 'info') {
      this.logger.log(
        `订单收款方回落品牌商户号: orderNo=${order.orderNo} reason=${payee.reason} store=${order.attributionStoreId ?? order.storeExternalId ?? '无'}`,
      );
    }

    try {
      const prepayId = await this.wechatPayService.createOrder({
        orderId: order.id,
        orderNo: order.orderNo,
        amount: order.totalAmountFen,
        description,
        openid: user.openid,
        ...(payee.subMchid ? { subMchid: payee.subMchid } : {}),
        ...(profitSharing ? { profitSharing: true } : {}),
      });

      // 收款特约商户号快照（partner 模式）：退款/查单/回调按订单快照定位收款方
      const paySubMchid = payee.subMchid;
      if (paySubMchid || profitSharing) {
        try {
          await this.prisma.order.update({
            where: { id: order.id },
            data: {
              ...(paySubMchid ? { paySubMchid } : {}),
              ...(profitSharing ? { profitSharable: true } : {}),
            },
          });
        } catch (error) {
          // 快照失败不阻塞支付：回调入账时仍会按实际 sub_mchid 补写
          this.logger.warn(
            `预支付写入收款特约商户号失败（不阻塞支付）: orderNo=${order.orderNo}`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }

      return {
        orderNo: order.orderNo,
        totalAmountFen: order.totalAmountFen,
        ...this.wechatPayService.getPayParams(prepayId),
      };
    } catch (error: any) {
      this.logger.error(`预支付创建失败: ${orderNo}`, error);
      throw new BadRequestException(error.message || '发起支付失败');
    }
  }
}
