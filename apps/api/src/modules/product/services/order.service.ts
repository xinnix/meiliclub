import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@meiliclub/database';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';
import {
  buildStoreOrderAttributionSnapshot,
  resolveOrderAttributionSnapshot,
} from '../../../common/order-attribution.helper';
import { PointsService } from '../../points/services/points.service';
import { GiftService } from '../../points/services/gift.service';
import { MembershipService } from '../../points/services/membership.service';
import { CopilotTaskService } from '../../task/services/copilot-task.service';
import { WechatService } from '../../wechat/wechat.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';
import { EventService } from '../../event/services/event.service';
import { UserReminderService } from '../../service-desk/services/user-reminder.service';
import { SettlementService } from '../../settlement/services/settlement.service';
import { ProfitSharingExecutionService } from '../../settlement/services/profit-sharing-execution.service';
import { SettingsService } from '../../settings/settings.service';
import { ChannelBindingService } from '../../channel/services/channel-binding.service';
import {
  findAttributionStore,
  isCallbackSubMchidAllowed,
} from '../../payment/services/payee-routing';
import { DISPLAY_ONLY_REJECT_MESSAGE } from './display-only.util';
import { evaluateMallDiscountCoupon } from './coupon-discount.util';

/** 待支付订单有效期（毫秒）；积分换购单建单时固化到 expireAt（gift.service 引用） */
export const ORDER_EXPIRE_MS = 2 * 60 * 60 * 1000;

/** 多商品合单的商品种数上限（与 shared CreateOrder/CreateMiniappOrderSchema max 对齐） */
export const MAX_ORDER_ITEMS = 10;

/** 单商品数量上限（与 shared OrderItemInputSchema max 对齐） */
const MAX_ITEM_QUANTITY = 99;

/** 收货人手机号打码：保留前 3 位与后 4 位（微信要求掩码传输，最后 4 位不能打） */
function maskPhone(phone: string): string {
  return phone.length >= 8 ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : '****';
}

/** 上报失败的错误文案截断长度（入库字段 wechat_shipping_error） */
const SHIP_ERROR_MAX_LEN = 500;

@Injectable()
export class OrderService extends BaseService<'order'> {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    prisma: PrismaService,
    private readonly orderNoService: OrderNoService,
    private readonly pointsService: PointsService,
    private readonly giftService: GiftService,
    private readonly membershipService: MembershipService,
    private readonly copilotTaskService: CopilotTaskService,
    private readonly wechatService: WechatService,
    private readonly customerProfileService: CustomerProfileService,
    private readonly eventService: EventService,
    private readonly userReminder: UserReminderService,
    @Optional() private readonly settlement?: SettlementService,
    @Optional() private readonly profitSharingExecution?: ProfitSharingExecutionService,
    @Optional() private readonly settings?: SettingsService,
    @Optional() private readonly channelBinding?: ChannelBindingService,
  ) {
    super(prisma, 'order');
  }

  /**
   * 回调收款商户号权威核验（支付回调 / 退款回调共用）：
   * - 订单已有 Order.paySubMchid 快照：必须与回调 sub_mchid 完全一致（防串户）；
   * - 快照为空（存量单 / 直连）：仅允许等于品牌主商户号（WX_PAY_SUB_MCH_ID）
   *   或该单归属门店 Merchant 的 subMchid，否则拒绝。
   */
  private async verifyCallbackSubMchid(
    tx: {
      store?: {
        findUnique?: (args: any) => Promise<any>;
      } | null;
    },
    order: {
      paySubMchid?: string | null;
      attributionStoreId?: string | null;
      storeExternalId?: number | null;
    },
    callbackSubMchid: string,
  ): Promise<boolean> {
    let storeMerchantSubMchid: string | null = null;
    if (!order.paySubMchid) {
      const store = await findAttributionStore(tx, order);
      storeMerchantSubMchid = store?.merchant?.subMchid ?? null;
    }
    return isCallbackSubMchidAllowed({
      callbackSubMchid,
      orderSnapshotSubMchid: order.paySubMchid,
      brandSubMchid: this.settings?.get?.('WX_PAY_SUB_MCH_ID'),
      storeMerchantSubMchid,
    });
  }

  /** 订单进入 COMPLETED 后旁路幂等落分账流水；失败只告警，绝不阻塞订单完成 */
  private async recordProfitSharingSafe(orderId: string, context: string): Promise<void> {
    if (!this.settlement) return;
    try {
      await this.settlement.recordForOrderSafe(orderId, context);
    } catch (err) {
      this.logger.warn(
        `[${context}] 分账记账异常（不阻塞订单完成）order=${orderId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** 统一事件流打点（vision §4.3）：best-effort、EventService.emit 内部永不抛出，fire-and-forget */
  private emitTradeEvent(
    type:
      | 'trade.order_created'
      | 'trade.order_paid'
      | 'trade.order_completed'
      | 'trade.order_refunded'
      | 'trade.order_cancelled'
      | 'order.shipped',
    order: {
      id: string;
      orderNo: string;
      totalAmountFen: number;
      contactId: string | null;
      userId: string | null;
      source: string;
    },
    extra?: {
      dedupeKey?: string;
      occurredAt?: Date;
      reason?: string;
      items?: { productId: string; qty: number }[];
    },
  ): void {
    void this.eventService.emit({
      type,
      source: order.source === 'KF_SESSION' ? 'kf' : 'mall',
      contactId: order.contactId ?? undefined,
      userId: order.userId ?? undefined,
      dedupeKey: extra?.dedupeKey,
      occurredAt: extra?.occurredAt,
      payload: {
        orderId: order.id,
        orderNo: order.orderNo,
        amountFen: order.totalAmountFen,
        ...(extra?.reason ? { reason: extra.reason } : {}),
        ...(extra?.items ? { items: extra.items.slice(0, 20) } : {}),
      },
    });
  }

  /**
   * 明细归一化：合并同商品（id 优先、slug 兜底解析后按 id 合并、数量累加）→
   * clamp 数量 [1,99]、条数 [1,10] → 快照价格。
   * requireActive=true 时校验 ACTIVE 且未删（小程序自主下单）；KF 逼单路径不校验（既有行为）。
   */
  private async resolveOrderLines(
    inputs: { productId: string; quantity?: number }[],
    opts: { requireActive: boolean },
  ): Promise<
    {
      product: {
        id: string;
        name: string;
        slug: string;
        priceFen: number;
        stock: number | null;
        categoryId?: string | null;
        categoryRef?: { displayOnly: boolean } | null;
      };
      quantity: number;
    }[]
  > {
    if (!inputs.length) throw new Error('请选择商品');

    // clamp 条数 + 数量，合并同商品（先按原始标识去重累加，累加总量再 clamp）
    const merged = new Map<string, number>();
    for (const item of inputs.slice(0, MAX_ORDER_ITEMS)) {
      const quantity = Math.min(MAX_ITEM_QUANTITY, Math.max(1, Math.trunc(item.quantity ?? 1)));
      merged.set(item.productId, (merged.get(item.productId) ?? 0) + quantity);
    }
    for (const [key, total] of merged) {
      merged.set(key, Math.min(MAX_ITEM_QUANTITY, total));
    }

    const keys = [...merged.keys()];
    // id 优先、slug 兜底（沿用 LLM 推荐链路传 slug 的既有语义）
    const products = await this.prisma.product.findMany({
      where: { OR: [{ id: { in: keys } }, { slug: { in: keys } }] },
      select: {
        id: true,
        name: true,
        slug: true,
        priceFen: true,
        status: true,
        stock: true,
        deletedAt: true,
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
        slug: string;
        priceFen: number;
        stock: number | null;
        categoryId?: string | null;
        categoryRef?: { displayOnly: boolean } | null;
      };
      quantity: number;
    }[] = [];
    for (const [key, quantity] of merged) {
      const product = byId.get(key) ?? bySlug.get(key);
      if (!product) throw new Error('Product not found');
      if (opts.requireActive && (product.status !== 'ACTIVE' || product.deletedAt)) {
        throw new Error('Product not found or not active');
      }
      const existing = lines.find((l) => l.product.id === product.id);
      if (existing) {
        existing.quantity = Math.min(MAX_ITEM_QUANTITY, existing.quantity + quantity);
      } else {
        lines.push({ product, quantity });
      }
    }
    if (lines.length > MAX_ORDER_ITEMS) throw new Error(`商品种数最多 ${MAX_ORDER_ITEMS} 种`);
    return lines;
  }

  /** 门店产品仅展示分类下商品禁止线上下单（后端硬拦截） */
  private assertNoDisplayOnlyProduct(
    lines: { product: { name: string; categoryRef?: { displayOnly: boolean } | null } }[],
  ): void {
    const hit = lines.find((l) => l.product.categoryRef?.displayOnly);
    if (hit) {
      throw new Error(`${DISPLAY_ONLY_REJECT_MESSAGE}（${hit.product.name}）`);
    }
  }

  /**
   * 下单预扣库存（三个建单入口共用）：仅对配置了库存（stock 非 null）的商品逐行条件扣减，
   * `stock >= quantity` 不满足即拒绝建单（防并发超卖）。stock 为 null 的商品不限库存，直接放行。
   * 返回实际扣减成功的行（含扣前/扣后库存），供建单拿到 orderId 后在同一事务写 RESERVE 流水。
   * 扣后库存由同一事务内反查（READ COMMITTED 下可见本事务自己的扣减），before = after + quantity。
   */
  private async reserveStock(
    tx: Prisma.TransactionClient,
    lines: { product: { id: string; name: string; stock: number | null }; quantity: number }[],
  ): Promise<{ productId: string; quantity: number; beforeStock: number; afterStock: number }[]> {
    const reserved: {
      productId: string;
      quantity: number;
      beforeStock: number;
      afterStock: number;
    }[] = [];
    for (const l of lines) {
      if (l.product.stock == null) continue;
      const hit = await tx.product.updateMany({
        where: { id: l.product.id, stock: { gte: l.quantity } },
        data: { stock: { decrement: l.quantity } },
      });
      if (hit.count === 0) throw new Error(`商品「${l.product.name}」库存不足`);
      const afterRow = await tx.product.findUnique({
        where: { id: l.product.id },
        select: { stock: true },
      });
      const afterStock =
        typeof afterRow?.stock === 'number' ? afterRow.stock : l.product.stock - l.quantity;
      reserved.push({
        productId: l.product.id,
        quantity: l.quantity,
        beforeStock: afterStock + l.quantity,
        afterStock,
      });
    }
    return reserved;
  }

  /** 写 RESERVE 流水（建单拿到 orderId 后、与建单同事务调用） */
  private async writeReserveLogs(
    tx: Prisma.TransactionClient,
    reserved: { productId: string; quantity: number; beforeStock: number; afterStock: number }[],
    orderId: string,
    orderNo: string,
  ): Promise<void> {
    if (reserved.length === 0) return;
    await tx.productStockLog.createMany({
      data: reserved.map((r) => ({
        productId: r.productId,
        type: 'RESERVE' as const,
        delta: -r.quantity,
        beforeStock: r.beforeStock,
        afterStock: r.afterStock,
        orderId,
        orderNo,
        reason: '下单预扣',
      })),
    });
  }

  /**
   * 关单/退款回补库存：只处理 stockReserved=true 的订单明细（真实预占了库存的行）。
   * 历史订单默认 false 自然跳过；回补后置 false（幂等，重复调用不会二次回补）。
   * 商品当前 stock 为 null（被改回不限）或商品不存在：记 warn 跳过，并清标记避免反复尝试
   *（防「空→数字」幽灵回补：下单时未预占，运营后续改为数字库存后关单不得凭空加回）。
   */
  private async restoreStockByOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    orderNo: string | null,
    reason: string,
  ): Promise<void> {
    const items = await tx.orderItem.findMany({
      where: { orderId, stockReserved: true },
      select: { id: true, productId: true, quantity: true },
    });
    for (const item of items) {
      const product = await tx.product.findUnique({
        where: { id: item.productId },
        select: { stock: true },
      });
      if (!product || product.stock == null) {
        this.logger.warn(
          `订单 ${orderNo ?? orderId} 商品 ${item.productId} 当前库存为不限/商品不存在，跳过回补并清除预占标记`,
        );
        await tx.orderItem.updateMany({
          where: { id: item.id, stockReserved: true },
          data: { stockReserved: false },
        });
        continue;
      }
      const updated = await tx.product.update({
        where: { id: item.productId },
        data: { stock: { increment: item.quantity } },
        select: { stock: true },
      });
      const afterStock = typeof updated?.stock === 'number' ? updated.stock : null;
      if (afterStock === null) {
        this.logger.warn(
          `订单 ${orderNo ?? orderId} 商品 ${item.productId} 回补后库存读取异常，跳过流水写入`,
        );
      } else {
        await tx.productStockLog.create({
          data: {
            productId: item.productId,
            type: 'RESTORE',
            delta: item.quantity,
            beforeStock: afterStock - item.quantity,
            afterStock,
            orderId,
            orderNo,
            reason,
          },
        });
      }
      await tx.orderItem.updateMany({
        where: { id: item.id, stockReserved: true },
        data: { stockReserved: false },
      });
    }
  }

  /**
   * 客服会话建单（AI 逼单/打包工具调用）：关联 Contact 与会话。
   * 支持多商品明细（items）；单商品入参（productId）自动归一化为单条明细。
   */
  async createOrder(data: {
    contactId: string;
    productId?: string;
    items?: { productId: string; quantity?: number }[];
    sessionId?: string;
    quantity?: number;
    metadata?: any;
    userId?: string;
  }) {
    const inputs = data.items?.length
      ? data.items
      : [{ productId: data.productId as string, quantity: data.quantity }];
    const lines = await this.resolveOrderLines(inputs, { requireActive: false });
    this.assertNoDisplayOnlyProduct(lines);
    const orderNo = await this.orderNoService.generate();
    const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);

    await this.prisma.$transaction(async (tx) => {
      const reserved = await this.reserveStock(tx, lines);
      const attribution = await resolveOrderAttributionSnapshot(tx, {
        userId: data.userId,
        contactId: data.contactId,
      });
      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'KF_SESSION',
          contactId: data.contactId,
          // 冗余字段写首商品（旧消费方兜底）；quantity=总件数；金额权威 = Σ items
          productId: lines[0].product.id,
          sessionId: data.sessionId,
          quantity: totalQuantity,
          unitPriceFen: lines[0].product.priceFen,
          totalAmountFen: lines.reduce((sum, l) => sum + l.product.priceFen * l.quantity, 0),
          status: 'PENDING',
          expireAt: new Date(Date.now() + ORDER_EXPIRE_MS),
          metadata: data.metadata,
          createdById: data.userId,
          ...attribution,
        },
      });
      await tx.orderItem.createMany({
        data: lines.map((l) => ({
          orderId: order.id,
          productId: l.product.id,
          quantity: l.quantity,
          unitPriceFen: l.product.priceFen,
          totalAmountFen: l.product.priceFen * l.quantity,
          stockReserved: l.product.stock != null,
        })),
      });
      await this.writeReserveLogs(tx, reserved, order.id, orderNo);
    });

    const created = await this.model.findUnique({
      where: { orderNo },
      include: {
        product: true,
        contact: true,
        items: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
            },
          },
        },
      },
    });
    if (created) {
      this.emitTradeEvent('trade.order_created', created, {
        items: created.items.map((i) => ({ productId: i.productId, qty: i.quantity })),
      });
    }
    return created;
  }

  /**
   * 退券辅助（订单超时关单 / 0 元单取消 / 退款回调共用）：
   * - 清晰策略分支点（allowRestore，待 owner 拍板「抵扣券订单退款是否整单退券」，当前默认 true）；
   * - 仅处理商城抵扣券（discountCouponId 且非 STORE_COUPON）及兑换卡（couponId）；
   * - 券仍在有效期内退回 ISSUED 并清 redeemedAt；已过期则置 EXPIRED。
   */
  private async releaseOrderCouponInTx(
    tx: Prisma.TransactionClient,
    order: {
      source?: string;
      discountCouponId?: string | null;
      couponId?: string | null;
    },
    opts: { allowRestore?: boolean } = {},
  ): Promise<void> {
    if (opts.allowRestore === false) return;
    const couponId =
      order.source !== 'STORE_COUPON' ? (order.discountCouponId ?? order.couponId ?? null) : null;
    if (!couponId) return;

    const coupon = await tx.coupon.findUnique({
      where: { id: couponId },
      select: { id: true, status: true, expireAt: true },
    });
    if (!coupon || coupon.status !== 'REDEEMED') return;

    const now = new Date();
    const stillValid = coupon.expireAt.getTime() > now.getTime();
    await tx.coupon.updateMany({
      where: { id: coupon.id, status: 'REDEEMED' },
      data: stillValid ? { status: 'ISSUED', redeemedAt: null } : { status: 'EXPIRED' },
    });
  }

  /**
   * 小程序商城下单：地址快照 + 支付截止时间 + 可选商城抵扣券（MALL_DISCOUNT）。
   * 支持多商品明细（items，购物车结算）；单商品入参（productId）自动归一化。
   * 下单事务内先执行推荐人门店/美容师空写继承（不阻断建单），再冻结本单归属快照。
   * 抵扣后实付为 0 元时直接 PAID（跳过微信支付，正常扣库存与写 OrderItem），响应带 skipPayment=true。
   */
  async createMiniappOrder(data: {
    userId: string;
    productId?: string;
    quantity?: number;
    items?: { productId: string; quantity?: number }[];
    addressId: string;
    referralCode?: string;
    couponId?: string;
  }) {
    const inputs = data.items?.length
      ? data.items
      : [{ productId: data.productId as string, quantity: data.quantity }];
    const lines = await this.resolveOrderLines(inputs, { requireActive: true });
    this.assertNoDisplayOnlyProduct(lines);

    const address = await this.prisma.address.findFirst({
      where: { id: data.addressId, userId: data.userId, deletedAt: null },
    });
    if (!address) throw new Error('收货地址不存在');

    const orderNo = await this.orderNoService.generate();
    const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);
    const originalAmountFen = lines.reduce((sum, l) => sum + l.product.priceFen * l.quantity, 0);
    const now = new Date();

    let isZeroPaid = false;

    await this.prisma.$transaction(async (tx) => {
      let discountFen = 0;
      let appliedCouponId: string | null = null;
      let appliedCouponName: string | null = null;

      if (data.couponId) {
        const coupon = await tx.coupon.findUnique({
          where: { id: data.couponId },
          include: { template: true },
        });
        if (!coupon) throw new Error('优惠券不存在');
        const owned = coupon.claimedUserId === data.userId || coupon.userId === data.userId;
        if (!owned) throw new Error('该优惠券不属于当前用户');

        const evalRes = evaluateMallDiscountCoupon({ coupon, lines, now });
        if (!evalRes.usable) {
          throw new Error(evalRes.unusableReason || '该优惠券不可用于当前订单');
        }

        // 原子占券：防并发重复用同一张券下单
        const occupied = await tx.coupon.updateMany({
          where: { id: coupon.id, status: 'ISSUED', expireAt: { gt: now } },
          data: { status: 'REDEEMED', claimedUserId: data.userId, redeemedAt: now },
        });
        if (occupied.count !== 1) {
          throw new Error('该优惠券已被使用或已过期，请重新选择');
        }

        discountFen = evalRes.estimatedDiscountFen;
        appliedCouponId = coupon.id;
        appliedCouponName = coupon.template.name;
      }

      const totalAmountFen = Math.max(0, originalAmountFen - discountFen);
      isZeroPaid = totalAmountFen === 0;

      const reserved = await this.reserveStock(tx, lines);
      if (this.channelBinding) {
        await this.tryInheritReferralChannelInTx(tx, data.userId, data.referralCode);
      }
      const attribution = await resolveOrderAttributionSnapshot(tx, { userId: data.userId });
      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'MINIAPP',
          userId: data.userId,
          productId: lines[0].product.id,
          quantity: totalQuantity,
          unitPriceFen: lines[0].product.priceFen,
          ...(appliedCouponId
            ? {
                originalAmountFen,
                discountFen,
                discountCouponId: appliedCouponId,
              }
            : {}),
          totalAmountFen,
          status: isZeroPaid ? 'PAID' : 'PENDING',
          ...(isZeroPaid
            ? { paidAt: now }
            : { expireAt: new Date(now.getTime() + ORDER_EXPIRE_MS) }),
          addressSnapshot: {
            receiver: address.receiver,
            phone: address.phone,
            province: address.province,
            city: address.city,
            district: address.district,
            detail: address.detail,
          },
          ...(appliedCouponId
            ? {
                metadata: {
                  discountCouponId: appliedCouponId,
                  couponName: appliedCouponName,
                  ...(isZeroPaid ? { zeroPayFreeRedeem: true } : {}),
                },
              }
            : {}),
          ...attribution,
        },
      });
      await tx.orderItem.createMany({
        data: lines.map((l) => ({
          orderId: order.id,
          productId: l.product.id,
          quantity: l.quantity,
          unitPriceFen: l.product.priceFen,
          totalAmountFen: l.product.priceFen * l.quantity,
          stockReserved: l.product.stock != null,
        })),
      });
      await this.writeReserveLogs(tx, reserved, order.id, orderNo);
    });

    const created = await this.model.findUnique({
      where: { orderNo },
      include: {
        product: true,
        items: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
            },
          },
        },
      },
    });
    if (created) {
      this.emitTradeEvent('trade.order_created', created, {
        items: created.items.map((i) => ({ productId: i.productId, qty: i.quantity })),
      });
      if (isZeroPaid) {
        this.emitTradeEvent('trade.order_paid', created, {
          dedupeKey: `order-paid:${created.id}`,
          occurredAt: created.paidAt ?? undefined,
        });
      }
      return { ...created, skipPayment: isZeroPaid };
    }
    return created;
  }

  /**
   * 下单事务内解析推荐人并空写继承其门店/美容师归属（非致命异常兜底，绝不阻塞建单）：
   * 1. 优先查 ReferralRelation(refereeId = userId) 取 referrerId；
   * 2. 无推荐关系且入参带 referralCode 时，按 User.referralCode 查推荐人（不写 ReferralRelation，
   *    保持「仅新客首单裂变积分」口径）；
   * 3. 命中推荐人后调用 ChannelBindingService.inheritFromReferrer，随后 resolveOrderAttributionSnapshot
   *    直接将新归属冻结进本单快照。
   */
  private async tryInheritReferralChannelInTx(
    tx: Prisma.TransactionClient,
    userId: string,
    referralCode?: string,
  ): Promise<void> {
    if (!this.channelBinding) return;
    try {
      let referrerId: string | null = null;
      const relation = await tx.referralRelation?.findUnique?.({
        where: { refereeId: userId },
        select: { referrerId: true },
      });
      referrerId = relation?.referrerId ?? null;

      if (!referrerId && referralCode?.trim()) {
        const normalizedCode = referralCode.trim().toUpperCase();
        const referrer = await tx.user?.findFirst?.({
          where: { referralCode: normalizedCode, deletedAt: null },
          select: { id: true },
        });
        referrerId = referrer?.id ?? null;
      }

      if (!referrerId || referrerId === userId) return;
      await this.channelBinding.inheritFromReferrer(tx, { userId, referrerId });
    } catch (err) {
      this.logger.warn(
        `下单事务内分享归属继承失败（不阻断建单）userId=${userId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * 门店收银台开单（admin /pos）：不关联用户（等客户扫码领取绑定），无地址快照（到店自提）。
   * 商品须 ACTIVE 未删（与小程序同口径，收银台不接受下架商品）；金额服务端权威计算。
   * 后续支付复用小程序 claimOrder → prepay → JSAPI 回调 markPaidByOrderNo 全链路。
   */
  async createStoreOrder(data: {
    storeId: string;
    items: { productId: string; quantity?: number }[];
    createdById: string;
    remark?: string;
  }) {
    const store = await this.prisma.store.findFirst({
      where: { id: data.storeId, deletedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        externalId: true,
        dealer: { select: { externalId: true } },
      },
    });
    if (!store) throw new Error('门店不存在');
    if (store.status !== 'ACTIVE') throw new Error('门店已停业，无法开单');

    const lines = await this.resolveOrderLines(data.items, { requireActive: true });
    const orderNo = await this.orderNoService.generate();
    const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);
    const attribution = buildStoreOrderAttributionSnapshot(store);

    await this.prisma.$transaction(async (tx) => {
      const reserved = await this.reserveStock(tx, lines);
      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'STORE',
          storeId: data.storeId,
          // 冗余字段写首商品（旧消费方兜底）；quantity=总件数；金额权威 = Σ items
          productId: lines[0].product.id,
          quantity: totalQuantity,
          unitPriceFen: lines[0].product.priceFen,
          totalAmountFen: lines.reduce((sum, l) => sum + l.product.priceFen * l.quantity, 0),
          status: 'PENDING',
          expireAt: new Date(Date.now() + ORDER_EXPIRE_MS),
          metadata: data.remark ? { posRemark: data.remark } : undefined,
          createdById: data.createdById,
          ...attribution,
        },
      });
      await tx.orderItem.createMany({
        data: lines.map((l) => ({
          orderId: order.id,
          productId: l.product.id,
          quantity: l.quantity,
          unitPriceFen: l.product.priceFen,
          totalAmountFen: l.product.priceFen * l.quantity,
          stockReserved: l.product.stock != null,
        })),
      });
      await this.writeReserveLogs(tx, reserved, order.id, orderNo);
    });

    const created = await this.model.findUnique({
      where: { orderNo },
      include: {
        product: true,
        store: { select: { id: true, name: true } },
        items: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
            },
          },
        },
      },
    });
    if (created) {
      this.emitTradeEvent('trade.order_created', created, {
        items: created.items.map((i) => ({ productId: i.productId, qty: i.quantity })),
      });
    }
    return created;
  }

  /**
   * 支付成功编排（支付回调调用）：
   * 事务内 Order→PAID、Contact→CONVERTED、Session→CONVERTED 全链路同步。
   * 已 PAID 的重复回调幂等返回；金额与订单不符时拒绝入账（抛错 → 回调返回 FAIL）。
   *
   * @param paySubMchid partner 模式回调返回的实际收款特约商户号：
   *   推进 PAID 时空写补全订单快照；与已存快照不一致时拒绝入账（防串户）
   */
  async markPaidByOrderNo(
    orderNo: string,
    transactionId: string,
    expectedAmountFen?: number,
    paySubMchid?: string,
  ) {
    let transitioned = false; // 幂等跳过的重复回调不打事件
    const updated = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { orderNo } });
      if (!order) throw new Error('Order not found');

      if (expectedAmountFen !== undefined && order.totalAmountFen !== expectedAmountFen) {
        this.logger.error(
          `回调金额不符，拒绝入账: 订单 ${orderNo} 应为 ${order.totalAmountFen} 分，回调 ${expectedAmountFen} 分`,
        );
        throw new Error(
          `Amount mismatch for order ${orderNo}: expected ${order.totalAmountFen}, got ${expectedAmountFen}`,
        );
      }

      // 收款方权威核验：订单已冻结的快照必须与回调实际收款商户号一致（config 变更导致的串户拒收）；
      // 快照为空（存量单/直连）仅允许品牌主商户号或该单归属门店 Merchant 的 sub_mchid
      const callbackSubMchid = paySubMchid?.trim() || undefined;
      if (callbackSubMchid) {
        const allowed = await this.verifyCallbackSubMchid(tx, order, callbackSubMchid);
        if (!allowed) {
          this.logger.error(
            `回调收款商户号不符，拒绝入账: 订单 ${orderNo} 快照 ${order.paySubMchid ?? '空'}，回调 ${callbackSubMchid}`,
          );
          throw new Error(
            `Pay sub_mchid mismatch for order ${orderNo}: expected ${order.paySubMchid ?? '(empty)'}, got ${callbackSubMchid}`,
          );
        }
      }

      if (order.status === 'PAID') {
        this.logger.log(`订单 ${orderNo} 已是 PAID，幂等跳过`);
        // 支付回调晚于状态推进时仍补齐收款商户号快照（仅空写）
        if (callbackSubMchid && !order.paySubMchid) {
          return tx.order.update({
            where: { id: order.id },
            data: { paySubMchid: callbackSubMchid },
          });
        }
        return order;
      }
      if (order.status !== 'PENDING') {
        throw new Error(`Order status is ${order.status}, expected PENDING`);
      }

      const updated = await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'PAID',
          paidAt: new Date(),
          paidTransactionId: transactionId,
          ...(callbackSubMchid && !order.paySubMchid ? { paySubMchid: callbackSubMchid } : {}),
        },
      });

      if (order.contactId) {
        await tx.contact.update({
          where: { id: order.contactId },
          data: {
            status: 'CONVERTED',
            convertedAt: new Date(),
            paidAmountFen: { increment: order.totalAmountFen },
          },
        });
      }

      // 用户侧累计消费（数据分析/圈选口径，与积分同主体）
      if (order.userId) {
        await tx.user.update({
          where: { id: order.userId },
          data: { totalPaidFen: { increment: order.totalAmountFen } },
        });
        // 成长值入账（等级判定口径，与累计消费同范围含兑换单现金价款；事务内幂等）
        await this.membershipService.applyGrowth(tx, {
          userId: order.userId,
          source: 'ORDER_PAID',
          sourceId: order.id,
          fen: order.totalAmountFen,
        });
      }

      if (order.sessionId) {
        await tx.conversationSession.update({
          where: { id: order.sessionId },
          data: { state: 'CONVERTED' },
        });
      }

      // 支付发分：幂等键 ORDER_PAID:${order.id}，兑换单（积分/兑换卡）不发分
      if (order.source !== 'POINTS_REDEEM' && order.source !== 'COUPON_REDEEM') {
        await this.pointsService.earnForOrder(tx, order);
      }

      transitioned = true;
      return updated;
    });

    if (transitioned) {
      this.emitTradeEvent('trade.order_paid', updated, {
        dedupeKey: `order-paid:${updated.id}`,
        occurredAt: updated.paidAt ?? undefined,
      });
    }

    // 客户画像异步更新（fire-and-forget）：换购/普通现金单经本方法入账；
    // 纯积分/兑换卡单 gift/coupon.service 直建 PAID 不经此路径，由每日 Cron 兜底
    void this.customerProfileService
      .scheduleUpdate({
        contactId: updated.contactId,
        userId: updated.userId,
        trigger: 'order_paid',
      })
      .catch((err: Error) =>
        this.logger.warn(`客户画像更新失败(订单 ${updated.orderNo}): ${err?.message}`),
      );

    return updated;
  }

  /**
   * 发货履约（admin）：PAID→SHIPPED + 履约钩子排期复购跟进任务（F7）。
   * 任务生成幂等且失败不阻断发货（见 CopilotTaskService）。
   * 有微信支付单号且用户有 openid 时，同步上报微信发货信息（失败不阻断，落 wechatShippingError 可重试）。
   */
  async shipOrder(
    id: string,
    data: { shipCompany: string; shipCompanyCode?: string; shipNo: string },
  ) {
    const updated = await this.model.update({
      where: { id },
      data: {
        status: 'SHIPPED',
        shipCompany: data.shipCompany,
        shipCompanyCode: data.shipCompanyCode,
        shipNo: data.shipNo,
        shippedAt: new Date(),
      },
      include: {
        product: { select: { name: true } },
        gift: { select: { name: true } },
        user: { select: { openid: true } },
        items: { include: { product: { select: { name: true } } } },
      },
    });

    // 复购任务商品名：多商品取首商品名 + 件数概要
    const itemNames = updated.items.map((i) => i.product?.name).filter((n): n is string => !!n);
    const productName =
      itemNames.length > 1
        ? `${itemNames[0]} 等${itemNames.length}件商品`
        : (itemNames[0] ?? updated.product?.name ?? updated.gift?.name);

    await this.copilotTaskService.createRepurchaseForOrder({
      id: updated.id,
      contactId: updated.contactId,
      orderNo: updated.orderNo,
      source: updated.source,
      totalAmountFen: updated.totalAmountFen,
      productName,
    });

    // M3-R 发货后跟进规则入口（order.shipped 本地事件；规则引擎按 userId 查绑定，
    // 顾客未绑定门店则 SKIPPED；dedupeKey 幂等防重发）
    this.emitTradeEvent('order.shipped', updated, {
      dedupeKey: `order-shipped:${updated.id}`,
      occurredAt: updated.shippedAt ?? undefined,
    });

    // C 端服务动态：发货提醒（站内展示，best-effort 不阻断）
    if (updated.userId) {
      await this.userReminder.deriveShipped({
        userId: updated.userId,
        orderId: updated.id,
        orderNo: updated.orderNo,
        productName,
        shipCompany: updated.shipCompany,
        shipNo: updated.shipNo,
      });
    }

    await this.tryUploadWechatShipping(updated);

    return updated;
  }

  /**
   * 重试上报微信发货信息（admin「重试同步」+ cron 兜底共用）。
   * 已上报过的单只复核 get_order，绝不重新 upload（每支付单仅一次重发机会）；
   * 仅当微信侧显示未发货（数据漂移）时才补一次 upload。
   */
  async syncWechatShipping(orderId: string) {
    const order = await this.model.findUnique({
      where: { id: orderId },
      include: {
        product: { select: { name: true } },
        gift: { select: { name: true } },
        user: { select: { openid: true } },
        items: { include: { product: { select: { name: true } } } },
      },
    });
    if (!order) throw new Error('Order not found');
    if (!order.paidTransactionId) return order; // 非微信支付单（积分兑换等），无需上报

    if (order.wechatShippingUploadedAt) {
      const state = await this.wechatService.getOrderShippingState(order.paidTransactionId);
      if (state === 1) {
        this.logger.warn(`订单 ${order.orderNo} 本地已标记上报但微信侧待发货，尝试补报一次`);
        await this.tryUploadWechatShipping(order);
      } else if (state !== null) {
        this.logger.log(`订单 ${order.orderNo} 微信侧发货状态 ${state}，无需重报`);
      }
      return this.model.findUnique({ where: { id: orderId } });
    }

    await this.tryUploadWechatShipping(order);
    return this.model.findUnique({ where: { id: orderId } });
  }

  /**
   * 上报微信发货信息（shipOrder / confirmDelivery 后置步骤）。失败只落 wechatShippingError，
   * 不抛错不阻断主流程。非微信支付单（无 paidTransactionId）或用户无 openid 时静默跳过。
   * opts.pickup=true 为门店到店自提单：logistics_type=4（用户自提），无物流单号，
   * tracking_no 以订单号占位（微信仅展示用）。
   */
  private async tryUploadWechatShipping(
    order: {
      id: string;
      orderNo: string;
      quantity: number;
      shippedAt: Date | null;
      paidTransactionId: string | null;
      shipCompanyCode: string | null;
      shipNo: string | null;
      addressSnapshot: unknown;
      product?: { name: string } | null;
      gift?: { name: string } | null;
      user?: { openid: string | null } | null;
      items?: { quantity: number; product?: { name: string } | null }[];
    },
    opts?: { pickup?: boolean },
  ) {
    const openid = order.user?.openid;
    if (!order.paidTransactionId || !openid) return;

    // 本地 dev 开关：测试单微信侧不计入可管理订单（errcode 10060001），上报必然失败，
    // 且反复调真实微信 API 会与生产互踢 access_token。只落错误文本可追溯，不置成功。
    if (process.env.WECHAT_SHIPPING_UPLOAD_DISABLED === 'true') {
      await this.model.update({
        where: { id: order.id },
        data: { wechatShippingError: 'WECHAT_SHIPPING_UPLOAD_DISABLED=true，本地跳过上报' },
      });
      return;
    }

    // 首次上报前设置发货消息跳转路径（幂等，进程内一次）
    await this.wechatService.setMsgJumpPath();

    // 多商品拼明细（120 字符微信侧截断）；存量单（无 items）回落旧逻辑
    const itemDesc = (
      order.items?.length
        ? order.items.map((i) => `${i.product?.name ?? '商品'}×${i.quantity}`).join('，')
        : `${order.product?.name ?? order.gift?.name ?? '商品'}×${order.quantity}`
    ).slice(0, 120);
    const snapshot = (order.addressSnapshot ?? null) as { phone?: string } | null;
    try {
      let result: 'ok' | 'already_shipped';
      if (opts?.pickup) {
        result = await this.wechatService.uploadShippingInfo({
          transactionId: order.paidTransactionId,
          openid,
          trackingNo: order.orderNo,
          expressCompany: '门店自提',
          itemDesc,
          logisticsType: 4, // 用户自提
        });
      } else {
        if (!order.shipCompanyCode || !order.shipNo) {
          throw new Error('缺少物流公司编码或单号，无法上报微信');
        }
        result = await this.wechatService.uploadShippingInfo({
          transactionId: order.paidTransactionId,
          openid,
          trackingNo: order.shipNo,
          expressCompany: order.shipCompanyCode,
          itemDesc,
          receiverContact: snapshot?.phone ? maskPhone(snapshot.phone) : undefined,
        });
      }
      await this.model.update({
        where: { id: order.id },
        data: {
          wechatShippingUploadedAt: order.shippedAt ?? new Date(),
          wechatShippingError: null,
        },
      });
      this.logger.log(
        `订单 ${order.orderNo} 微信发货信息上报${result === 'ok' ? '成功' : '命中已发货'}`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`订单 ${order.orderNo} 微信发货信息上报失败: ${msg}`);
      await this.model.update({
        where: { id: order.id },
        data: { wechatShippingError: msg.slice(0, SHIP_ERROR_MAX_LEN) },
      });
    }
  }

  /**
   * 用户确认收货（小程序端）。微信支付单须经 get_order 复核（官方安全要求）；
   * 无支付单号的单（积分兑换/兑换卡）直接完成。
   */
  async confirmReceipt(orderNo: string, userId: string) {
    const order = await this.model.findFirst({ where: { orderNo, userId } });
    if (!order) throw new Error('订单不存在');
    if (order.status === 'COMPLETED') {
      // 幂等重入：顺带补一次分账记账（recordForOrderSafe 自身幂等，已有流水返回 EXISTS），
      // 避免首次记账失败/被超上限拒绝后重复确认收货仍无流水
      await this.recordProfitSharingSafe(order.id, 'confirmReceipt');
      return order;
    }
    if (order.status !== 'SHIPPED') {
      throw new Error(`订单状态为 ${order.status}，无法确认收货`);
    }

    if (order.paidTransactionId) {
      const state = await this.wechatService.getOrderShippingState(order.paidTransactionId);
      if (state === null || (state !== 3 && state !== 4)) {
        throw new Error('请先在微信确认收货弹窗中完成确认');
      }
    }

    const updated = await this.model.update({
      where: { id: order.id },
      data: { status: 'COMPLETED', confirmedAt: new Date() },
    });
    await this.recordProfitSharingSafe(updated.id, 'confirmReceipt');
    await this.deriveCompletedReminders(updated, updated.confirmedAt ?? new Date());
    this.emitTradeEvent('trade.order_completed', updated, {
      dedupeKey: `order-completed:${updated.id}`,
    });
    return updated;
  }

  /**
   * 门店单到店交付确认（admin /pos）：PAID→COMPLETED 条件推进（CAS，幂等重入安全）。
   * 不走 SHIPPED（无物流语义），confirmedAt 复用为交付时间；
   * 后置 best-effort 上报微信发货信息（logistics_type=4 用户自提，合规要求），
   * 不触发复购任务（那是发货履约钩子，到店交付无物流语义）。
   */
  async confirmDelivery(orderId: string) {
    const confirmedAt = new Date();
    const closed = await this.model.updateMany({
      where: { id: orderId, status: 'PAID' },
      data: { status: 'COMPLETED', confirmedAt },
    });
    if (closed.count === 0) {
      const order = await this.model.findUnique({ where: { id: orderId } });
      if (!order) throw new Error('Order not found');
      if (order.status === 'COMPLETED') return order; // 幂等
      throw new Error(`订单状态为 ${order.status}，无法确认交付`);
    }

    const updated = await this.model.findUnique({
      where: { id: orderId },
      include: {
        product: { select: { name: true } },
        gift: { select: { name: true } },
        user: { select: { openid: true } },
        items: { include: { product: { select: { name: true } } } },
      },
    });
    if (!updated) throw new Error('Order not found');

    await this.recordProfitSharingSafe(updated.id, 'confirmDelivery');

    // C 端服务动态「已完成」（STORE 单领取后必有 userId）
    await this.deriveCompletedReminders(updated, confirmedAt);

    // 微信发货信息（用户自提）：微信侧永久「待发货」会引发未发货投诉/退款，须补报
    await this.tryUploadWechatShipping(updated, { pickup: true });

    this.emitTradeEvent('trade.order_completed', updated, {
      dedupeKey: `order-completed:${updated.id}`,
    });

    return updated;
  }

  /**
   * 0 元兑换单核销（线下提货，backlog Phase 2.5 #7 收窄版）：凭订单号原子核销。
   * 仅接受积分/兑换卡来源且 0 元的单（0 元单建单即 PAID、无支付环节，PENDING 0 元仅防御兼容），
   * CAS 条件更新防并发双核销，终态语义对齐 F12 confirmDelivery 自提单（不走 SHIPPED）。
   * 幂等：已 COMPLETED 的重复核销直接返回，无副作用；
   * 协同：CANCELLED/退款中/已退款单拒绝（不在 CAS 白名单），核销后取消退积分路径
   * 随 COMPLETED 状态被 cancelRedeemOrder 守卫拒绝；超时关单 Cron 只扫 PENDING，互不干扰。
   */
  async verifyRedeemOrder(orderNo: string) {
    const verifiedAt = new Date();
    const cas = await this.model.updateMany({
      where: {
        orderNo,
        source: { in: ['POINTS_REDEEM', 'COUPON_REDEEM'] },
        totalAmountFen: 0,
        status: { in: ['PAID', 'PENDING'] },
      },
      data: { status: 'COMPLETED', confirmedAt: verifiedAt },
    });

    const order = await this.model.findUnique({
      where: { orderNo },
      select: {
        id: true,
        orderNo: true,
        status: true,
        source: true,
        totalAmountFen: true,
        userId: true,
        contactId: true,
        productId: true,
        giftId: true,
      },
    });
    if (!order) throw new Error('订单不存在');

    if (cas.count === 0) {
      if (order.source !== 'POINTS_REDEEM' && order.source !== 'COUPON_REDEEM') {
        throw new Error('仅兑换卡/礼品订单支持核销');
      }
      if (order.totalAmountFen > 0) {
        throw new Error('含现金的换购单不支持 0 元核销');
      }
      if (order.status === 'COMPLETED') return order; // 幂等重放
      throw new Error(`订单状态为 ${order.status}，无法核销`);
    }

    this.logger.log(`0 元兑换单 ${order.orderNo}（${order.source}）已核销`);
    await this.recordProfitSharingSafe(order.id, 'verifyRedeemOrder');
    this.emitTradeEvent('trade.order_completed', order, {
      dedupeKey: `order-completed:${order.id}`,
    });
    await this.deriveCompletedReminders(order, verifiedAt);
    return order;
  }

  /** COMPLETED 落地后的 C 端服务动态派生（确认收货 / 微信侧懒同步两条路径共用） */
  private async deriveCompletedReminders(
    order: {
      userId: string | null;
      id: string;
      orderNo: string;
      productId: string | null;
      giftId: string | null;
    },
    confirmedAt: Date,
  ) {
    if (!order.userId) return;
    try {
      const product = order.productId
        ? await this.prisma.product.findUnique({
            where: { id: order.productId },
            // slug：收货/复购动态直达商品详情；description：使用指引提取源（reminder-copy）
            select: { name: true, slug: true, description: true },
          })
        : null;
      const gift =
        !product && order.giftId
          ? await this.prisma.gift.findUnique({
              where: { id: order.giftId },
              select: { name: true },
            })
          : null;
      await this.userReminder.deriveCompleted(
        {
          userId: order.userId,
          orderId: order.id,
          orderNo: order.orderNo,
          productName: product?.name ?? gift?.name,
          productSlug: product?.slug,
          description: product?.description,
        },
        confirmedAt,
      );
    } catch (err) {
      this.logger.warn?.(`订单 ${order.orderNo} 服务动态派生失败: ${(err as Error).message}`);
    }
  }

  /**
   * 惰性同步微信侧状态（用户查订单详情时调用）：
   * SHIPPED 单若微信侧已确认收货/交易完成（用户从微信服务消息确认、或超时自动确认），落地 COMPLETED。
   */
  async syncFromWechatIfNeeded(orderId: string) {
    const order = await this.model.findUnique({ where: { id: orderId } });
    if (!order || order.status !== 'SHIPPED' || !order.paidTransactionId) return order;

    const state = await this.wechatService.getOrderShippingState(order.paidTransactionId);
    if (state === 3 || state === 4) {
      this.logger.log(`订单 ${order.orderNo} 微信侧已确认收货（state=${state}），同步落地`);
      const updated = await this.model.update({
        where: { id: orderId },
        data: { status: 'COMPLETED', confirmedAt: new Date() },
      });
      await this.recordProfitSharingSafe(updated.id, 'syncFromWechat');
      await this.deriveCompletedReminders(updated, updated.confirmedAt ?? new Date());
      // 补发 trade.order_completed（与 confirmReceipt/confirmDelivery 同 dedupeKey 幂等，避免推荐首单漏发积分）
      this.emitTradeEvent('trade.order_completed', updated, {
        dedupeKey: `order-completed:${updated.id}`,
      });
      return updated;
    }
    return order;
  }

  /** cron 兜底：重试上报失败的发货单（10 分钟一轮，单轮上限 20 单） */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async retryWechatShippingUpload() {
    if (process.env.WECHAT_SHIPPING_UPLOAD_DISABLED === 'true') return; // 本地 dev 静默跳过
    const orders = await this.model.findMany({
      where: {
        status: 'SHIPPED',
        paidTransactionId: { not: null },
        wechatShippingUploadedAt: null,
        updatedAt: { lt: new Date(Date.now() - 5 * 60 * 1000) }, // 避开刚发货的同步上报
      },
      take: 20,
    });
    for (const order of orders) {
      try {
        await this.syncWechatShipping(order.id);
      } catch (error) {
        this.logger.warn(
          `cron 重试订单 ${order.orderNo} 微信上报失败: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  async markRefunded(
    orderId: string,
    amount: number,
    reason: string,
    opts?: { allowStatuses?: ('PAID' | 'SHIPPED' | 'COMPLETED')[] },
  ) {
    const order = await this.model.findUnique({ where: { id: orderId } });
    if (!order) throw new Error('Order not found');
    const allowed = opts?.allowStatuses ?? ['PAID'];
    if (!allowed.includes(order.status as any)) {
      throw new Error(`Order status is ${order.status}, expected ${allowed.join('/')}`);
    }

    return this.model.update({
      where: { id: orderId },
      data: {
        status: 'REFUNDING',
        refundAmountFen: amount,
        refundReason: reason,
      },
    });
  }

  async handleRefundCallback(orderNo: string, subMchid?: string) {
    let transitioned = false; // 幂等跳过/非 REFUNDING 忽略均不打事件
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { orderNo } });
      if (!order) throw new Error('Order not found');

      // 退款回调收款商户号权威核验：快照一致才推进；快照为空仅允许品牌主商户号或归属门店商户号
      const callbackSubMchid = subMchid?.trim() || undefined;
      if (callbackSubMchid) {
        const allowed = await this.verifyCallbackSubMchid(tx, order, callbackSubMchid);
        if (!allowed) {
          this.logger.error(
            `退款回调收款商户号不符，拒绝处理: 订单 ${orderNo} 快照 ${order.paySubMchid ?? '空'}，回调 ${callbackSubMchid}`,
          );
          throw new Error(
            `Refund sub_mchid mismatch for order ${orderNo}: expected ${order.paySubMchid ?? '(empty)'}, got ${callbackSubMchid}`,
          );
        }
      }

      if (order.status === 'REFUNDED') {
        this.logger.log(`订单 ${orderNo} 已是 REFUNDED，幂等跳过`);
        return order;
      }
      if (order.status !== 'REFUNDING') {
        // 微信商户平台手动退款也会回调此 URL，本地非 REFUNDING（如 SHIPPED 在途单）时不无限报错，让微信停止重试
        this.logger.warn(`订单 ${orderNo} 状态为 ${order.status}，非 REFUNDING，忽略退款回调`);
        return order;
      }

      const updated = await tx.order.update({
        where: { orderNo },
        data: {
          status: 'REFUNDED',
          refundedAt: new Date(),
        },
      });

      if (order.refundAmountFen && order.contactId) {
        await tx.contact.update({
          where: { id: order.contactId },
          data: { paidAmountFen: { decrement: order.refundAmountFen } },
        });
      }
      // 用户侧累计消费对称扣减（数据分析/圈选口径）
      if (order.refundAmountFen && order.userId) {
        await tx.user.update({
          where: { id: order.userId },
          data: { totalPaidFen: { decrement: order.refundAmountFen } },
        });
        // 成长值对称回扣（按原支付流水比例；年内不实时降级，周期结算统一体现）
        await this.membershipService.applyGrowth(tx, {
          userId: order.userId,
          source: 'ORDER_REFUND',
          sourceId: order.id,
          fen: order.refundAmountFen,
          originTotalFen: order.totalAmountFen,
        });
        // 支付奖励积分对称撤回（与成长值 ORDER_REFUND 对齐；仅撤回曾发过 ORDER_PAID 的现金/部分抵扣单）
        if (order.source !== 'POINTS_REDEEM' && order.source !== 'COUPON_REDEEM') {
          await this.pointsService.revokeForOrderRefund?.(tx, {
            orderId: order.id,
            userId: order.userId,
            refundAmountFen: order.refundAmountFen,
            originTotalFen: order.totalAmountFen,
          });
        }
      }

      // 现金商品单：退款成功回补下单时预扣的库存（积分换购单走下方 gift 分支；
      // 兑换单无 orderItem，回补自然为空操作，不分支处理）
      await this.restoreStockByOrder(tx, order.id, order.orderNo ?? null, '退款回补');

      // 积分换购单：现金退款成功后回补积分与库存（与退款发起解耦——发起时不动补偿，
      // 退款 API 失败只需回滚 REFUNDING 状态；补偿幂等键与「取消退积分」共用：
      // 同一单只会走其中一条路径）。整体事务化：补偿失败即回滚 REFUNDED，等微信重试回调。
      if (order.source === 'POINTS_REDEEM' && order.giftId) {
        await tx.gift.updateMany({
          where: { id: order.giftId },
          data: { stock: { increment: order.quantity } },
        });
        // 钱包分流（D5-B）：STAFF 单回员工钱包；STAFF 纯积分单本无现金退款路径，防御性兜底
        if (order.walletType === 'STAFF') {
          await this.giftService.refundStaffRedeemPoints(tx, order.id);
        } else {
          const spendLedger = await tx.pointsLedger.findFirst({
            where: { refOrderId: order.id, reasonCode: 'ORDER_REDEEM' },
          });
          if (spendLedger && spendLedger.userId) {
            const refundKey = `ORDER_REDEEM_REFUND:${order.id}`;
            const exists = await tx.pointsLedger.findUnique({
              where: { idempotencyKey: refundKey },
            });
            if (!exists) {
              await this.pointsService.earn(tx, {
                userId: spendLedger.userId,
                delta: -spendLedger.delta,
                reason: '换购退款退回积分',
                reasonCode: 'ORDER_REDEEM_REFUND',
                idempotencyKey: refundKey,
                refOrderId: order.id,
              });
            }
          }
        }
      }

      // 全额退款：抵扣券（MALL_DISCOUNT）退回可用态（策略开关点，待 owner 终拍确认是否可配置关闭）
      const isFullRefund =
        order.totalAmountFen === 0 || (order.refundAmountFen ?? 0) >= order.totalAmountFen;
      if (isFullRefund && order.source !== 'STORE_COUPON' && order.discountCouponId) {
        await this.releaseOrderCouponInTx(tx, order, { allowRestore: true });
      }

      // 全额退款作废未结算分账流水（SETTLED_OFFLINE 不自动冲销，由服务内记日志）；不阻塞退款
      if (isFullRefund && this.settlement) {
        try {
          await this.settlement.voidForOrderFullRefundInTx(tx, order.id);
        } catch (err) {
          this.logger.warn(
            `订单 ${orderNo} 退款作废分账流水异常（不阻塞退款）: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }

      transitioned = true;
      return updated;
    });
    if (transitioned) {
      this.emitTradeEvent('trade.order_refunded', result, {
        dedupeKey: `order-refunded:${result.id}`,
        occurredAt: result.refundedAt ?? undefined,
        reason: result.refundReason ?? undefined,
      });
      // 第 3 步 3A 退款联动：未分账取消 / 已分账生成分账回退（旁路，失败绝不阻塞退款主流程）
      if (this.profitSharingExecution) {
        try {
          await this.profitSharingExecution.handleRefundForOrder(result.id);
        } catch (err) {
          this.logger.warn(
            `订单 ${orderNo} 退款联动分账引擎异常（不阻塞退款）: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
    }
    return result;
  }

  /**
   * 关闭超时未支付的积分换购单（payment 模块 OrderExpiryService 在确认微信侧未付后调用；
   * 本类不可引 PaymentModule 否则与 PaymentModule→ProductModule 成环）。
   * 条件更新守卫：并发支付回调已入账时 count=0 放弃关单。回补库存 + 积分（幂等键同取消退积分）。
   */
  async cancelExpiredRedeemOrder(orderId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || order.source !== 'POINTS_REDEEM' || order.status !== 'PENDING') return null;

      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const closed = await tx.order.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          metadata: { ...meta, cancelReason: '超时未支付，系统自动关闭' },
        },
      });
      if (closed.count === 0) return null;

      if (order.giftId) {
        await tx.gift.updateMany({
          where: { id: order.giftId },
          data: { stock: { increment: order.quantity } },
        });
      }

      // 钱包分流（D5-B）：STAFF 纯积分单建单即 PAID、不会进 PENDING 扫描，
      // 分支为双钱包不变量的显式兜底；顾客回补路径原样不动。
      if (order.walletType === 'STAFF') {
        await this.giftService.refundStaffRedeemPoints(tx, order.id);
      } else {
        const spendLedger = await tx.pointsLedger.findFirst({
          where: { refOrderId: order.id, reasonCode: 'ORDER_REDEEM' },
        });
        if (spendLedger && spendLedger.userId) {
          const refundKey = `ORDER_REDEEM_REFUND:${order.id}`;
          const exists = await tx.pointsLedger.findUnique({ where: { idempotencyKey: refundKey } });
          if (!exists) {
            await this.pointsService.earn(tx, {
              userId: spendLedger.userId,
              delta: -spendLedger.delta,
              reason: '换购超时退回积分',
              reasonCode: 'ORDER_REDEEM_REFUND',
              idempotencyKey: refundKey,
              refOrderId: order.id,
            });
          }
        }
      }

      this.logger.log(`积分换购单 ${order.orderNo} 超时未支付，已关单并回补积分/库存`);
      return order;
    });
    if (result) {
      this.emitTradeEvent('trade.order_cancelled', result, {
        dedupeKey: `order-cancelled:${result.id}`,
        reason: '超时未支付，系统自动关闭',
      });
    }
    return result;
  }

  /**
   * 关闭超时未支付的普通 PENDING 单（payment 模块 OrderExpiryService 在确认微信侧未付后调用）。
   * 关单做状态 CAS + 事件打点，并回补下单时预扣的库存；source 白名单防误关兑换类单。
   */
  async cancelExpiredOrder(orderId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || order.status !== 'PENDING') return null;
      if (order.source !== 'KF_SESSION' && order.source !== 'MINIAPP' && order.source !== 'STORE') {
        return null;
      }

      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const closed = await tx.order.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          metadata: { ...meta, cancelReason: '超时未支付，系统自动关闭' },
        },
      });
      if (closed.count === 0) return null;

      await this.restoreStockByOrder(tx, orderId, order.orderNo ?? null, '超时关单回补');
      await this.releaseOrderCouponInTx(tx, order, { allowRestore: true });

      this.logger.log(`订单 ${order.orderNo}（${order.source}）超时未支付，已自动关单`);
      return order;
    });
    if (result) {
      this.emitTradeEvent('trade.order_cancelled', result, {
        dedupeKey: `order-cancelled:${result.id}`,
        reason: '超时未支付，系统自动关闭',
      });
    }
    return result;
  }

  /**
   * 0 元直付订单取消（不走微信支付退款）：适用于全额抵扣免兑单（MINIAPP + 0 元）与兑换卡单（COUPON_REDEEM + 0 元）。
   * - 拒绝 STORE_COUPON（到店券走 StoreCouponClaimService.cancelUnfulfilledOrder，绝不误伤 StoreSettlementRecord）
   *   和 POINTS_REDEEM（积分单走 GiftService.cancelRedeemOrder）；
   * - 默认仅允许未发货（PAID）；管理员审核通过售后申请时传 allowAfterShipped=true 放行 SHIPPED/COMPLETED；
   * - 单事务内：状态 → CANCELLED（CAS）+ 回补库存 + 抵扣券/兑换卡退回 ISSUED（未过期）+ 作废 ProfitSharingLedger。
   */
  async cancelZeroAmountOrder(
    orderId: string,
    cancelReason: string,
    opts?: { restoreCoupon?: boolean; allowAfterShipped?: boolean; reviewedById?: string },
  ) {
    const reason = cancelReason?.trim() || '0 元订单取消';
    const allowedStatuses = opts?.allowAfterShipped
      ? (['PAID', 'SHIPPED', 'COMPLETED'] as const)
      : (['PAID'] as const);
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new Error('订单不存在');
      if (order.source === 'STORE_COUPON') {
        throw new Error('到店券订单请使用「取消到店单」操作');
      }
      if (order.source === 'POINTS_REDEEM') {
        throw new Error('积分兑换单请使用「取消退积分」操作');
      }
      if (order.totalAmountFen !== 0) {
        throw new Error('非 0 元订单请使用微信退款');
      }
      if (!allowedStatuses.includes(order.status as any)) {
        throw new Error(`订单状态为 ${order.status}，仅未发货的已支付 0 元单可取消`);
      }

      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const closed = await tx.order.updateMany({
        where: { id: orderId, status: { in: [...allowedStatuses] }, totalAmountFen: 0 },
        data: {
          status: 'CANCELLED',
          ...(opts?.reviewedById
            ? {
                refundRequestStatus: 'APPROVED',
                refundReviewedAt: new Date(),
                refundReviewedById: opts.reviewedById,
              }
            : {}),
          metadata: { ...meta, cancelReason: reason },
        },
      });
      if (closed.count === 0) {
        throw new Error('订单状态已变化，请刷新后重试');
      }

      await this.restoreStockByOrder(tx, order.id, order.orderNo ?? null, '0元订单取消回补');
      await this.releaseOrderCouponInTx(tx, order, {
        allowRestore: opts?.restoreCoupon ?? true,
      });

      // 防御性作废可能存在的分账流水（不触碰 StoreSettlementRecord）
      if (this.settlement) {
        try {
          await this.settlement.voidForOrderFullRefundInTx(tx, order.id);
        } catch (err) {
          this.logger.warn(
            `0 元订单 ${order.orderNo} 取消作废分账流水异常（不阻塞取消）: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }

      return tx.order.findUnique({ where: { id: order.id } });
    });

    if (result) {
      this.logger.log(`0 元订单 ${result.orderNo} 已取消（原因：${reason}）`);
      this.emitTradeEvent('trade.order_cancelled', result, {
        dedupeKey: `order-cancelled:${result.id}`,
        reason,
      });
    }
    return result;
  }

  /**
   * 用户自助取消未支付订单（PENDING → CANCELLED）：直接执行，无需审核。
   * 同步回补预占库存并退回已占用的商城抵扣券（未过期退回 ISSUED）。
   */
  async cancelPendingOrderByUser(orderNo: string, userId: string, reason = '用户主动取消') {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({ where: { orderNo, userId } });
      if (!order) throw new Error('订单不存在');
      if (order.status !== 'PENDING') {
        throw new Error(`订单状态为 ${order.status}，无法直接取消`);
      }

      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const closed = await tx.order.updateMany({
        where: { id: order.id, userId, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          metadata: { ...meta, cancelReason: reason },
        },
      });
      if (closed.count === 0) {
        throw new Error('订单状态已变化，请刷新后重试');
      }

      await this.restoreStockByOrder(tx, order.id, order.orderNo ?? null, '用户取消回补');
      await this.releaseOrderCouponInTx(tx, order, { allowRestore: true });

      return tx.order.findUnique({ where: { id: order.id } });
    });

    if (result) {
      this.emitTradeEvent('trade.order_cancelled', result, {
        dedupeKey: `order-cancelled:${result.id}`,
        reason,
      });
    }
    return result;
  }

  /**
   * 用户提交售后/退款申请（PAID / SHIPPED / COMPLETED 均可申请；到店券核销后禁止申请）：
   * 写入 refundRequestStatus=PENDING，等待后台管理员审核通过/拒绝。
   */
  async submitRefundRequest(
    orderNo: string,
    userId: string,
    input: { reason: string; note?: string },
  ) {
    const order = await this.prisma.order.findFirst({ where: { orderNo, userId } });
    if (!order) throw new Error('订单不存在');
    if (order.source === 'STORE_COUPON') {
      throw new Error(
        order.status === 'COMPLETED'
          ? '到店体验券已核销，暂不支持售后撤销'
          : '未核销到店券请直接取消选店，券将退回券包',
      );
    }
    if (!['PAID', 'SHIPPED', 'COMPLETED'].includes(order.status)) {
      throw new Error(`当前订单状态（${order.status}）不支持申请售后`);
    }
    if (order.refundRequestStatus === 'PENDING') {
      throw new Error('该订单已有审核中的售后申请，请耐心等待处理');
    }
    // 0 元免兑单：未发货可申请取消，已发货/已完成也允许提交售后申请由管理员审核或联系客服
    return this.prisma.order.update({
      where: { id: order.id },
      data: {
        refundRequestStatus: 'PENDING',
        refundRequestReason: input.reason.trim(),
        refundRequestNote: input.note?.trim() || null,
        refundRequestedAt: new Date(),
        refundReviewedAt: null,
        refundReviewedById: null,
        refundRejectReason: null,
      },
    });
  }

  /**
   * 管理员拒绝售后申请：必填拒绝理由 + 写站内服务提醒通知用户（best-effort）。
   */
  async rejectRefundRequest(orderId: string, rejectReason: string, adminId?: string) {
    const reason = rejectReason.trim();
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new Error('订单不存在');
    if (order.refundRequestStatus !== 'PENDING') {
      throw new Error('该订单没有待审核的售后申请');
    }

    const updated = await this.prisma.order.update({
      where: { id: order.id },
      data: {
        refundRequestStatus: 'REJECTED',
        refundRejectReason: reason,
        refundReviewedAt: new Date(),
        refundReviewedById: adminId ?? null,
      },
    });

    // 站内服务动态通知用户拒绝理由（best-effort，不阻断审核）
    if (order.userId) {
      try {
        await this.prisma.userServiceReminder.upsert({
          where: {
            type_sourceId: {
              type: 'ADVISOR_ACTION',
              sourceId: `refund-reject:${order.id}:${Date.now()}`,
            },
          },
          create: {
            userId: order.userId,
            type: 'ADVISOR_ACTION',
            title: '售后申请未通过审核',
            body: `订单 ${order.orderNo} 售后申请已被拒绝，理由：${reason}`,
            linkPath: `/pages/order/detail?orderNo=${order.orderNo}`,
            sourceType: 'ORDER',
            sourceId: `refund-reject:${order.id}:${Date.now()}`,
            occurredAt: new Date(),
            metadata: { orderNo: order.orderNo, rejectReason: reason },
          },
          update: {},
        });
      } catch (err) {
        this.logger.warn(
          `售后拒绝通知写入失败（不阻塞审核）order=${order.orderNo}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return updated;
  }
}
