import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';
import { PointsService } from '../../points/services/points.service';
import { CopilotTaskService } from '../../task/services/copilot-task.service';
import { WechatService } from '../../wechat/wechat.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';

/** 待支付订单有效期（毫秒） */
const ORDER_EXPIRE_MS = 2 * 60 * 60 * 1000;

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
    private readonly copilotTaskService: CopilotTaskService,
    private readonly wechatService: WechatService,
    private readonly customerProfileService: CustomerProfileService,
  ) {
    super(prisma, 'order');
  }

  /**
   * 客服会话建单（AI 逼单时调用）：关联 Contact 与会话
   */
  async createOrder(data: {
    contactId: string;
    productId: string;
    sessionId?: string;
    quantity?: number;
    metadata?: any;
    userId?: string;
  }) {
    // LLM 推荐链路传的是 slug（formatForPrompt 以 slug 为产品标识），id 未中时回退 slug 查询
    let product = await this.prisma.product.findUnique({
      where: { id: data.productId },
    });
    if (!product) {
      product = await this.prisma.product.findUnique({ where: { slug: data.productId } });
    }
    if (!product) throw new Error('Product not found');

    const quantity = data.quantity ?? 1;
    const orderNo = await this.orderNoService.generate();

    return this.model.create({
      data: {
        orderNo,
        source: 'KF_SESSION',
        contactId: data.contactId,
        productId: product.id,
        sessionId: data.sessionId,
        quantity,
        unitPriceFen: product.priceFen,
        totalAmountFen: product.priceFen * quantity,
        status: 'PENDING',
        expireAt: new Date(Date.now() + ORDER_EXPIRE_MS),
        metadata: data.metadata,
        createdById: data.userId,
      },
      include: { product: true, contact: true },
    });
  }

  /**
   * 小程序商城下单：地址快照 + 支付截止时间
   */
  async createMiniappOrder(data: {
    userId: string;
    productId: string;
    quantity?: number;
    addressId: string;
  }) {
    const product = await this.prisma.product.findFirst({
      where: { id: data.productId, status: 'ACTIVE', deletedAt: null },
    });
    if (!product) throw new Error('Product not found or not active');

    const address = await this.prisma.address.findFirst({
      where: { id: data.addressId, userId: data.userId, deletedAt: null },
    });
    if (!address) throw new Error('收货地址不存在');

    const quantity = data.quantity ?? 1;
    const orderNo = await this.orderNoService.generate();

    return this.model.create({
      data: {
        orderNo,
        source: 'MINIAPP',
        userId: data.userId,
        productId: data.productId,
        quantity,
        unitPriceFen: product.priceFen,
        totalAmountFen: product.priceFen * quantity,
        status: 'PENDING',
        addressSnapshot: {
          receiver: address.receiver,
          phone: address.phone,
          province: address.province,
          city: address.city,
          district: address.district,
          detail: address.detail,
        },
        expireAt: new Date(Date.now() + ORDER_EXPIRE_MS),
      },
      include: { product: true },
    });
  }

  /**
   * 支付成功编排（支付回调调用）：
   * 事务内 Order→PAID、Contact→CONVERTED、Session→CONVERTED 全链路同步。
   * 已 PAID 的重复回调幂等返回；金额与订单不符时拒绝入账（抛错 → 回调返回 FAIL）。
   */
  async markPaidByOrderNo(orderNo: string, transactionId: string, expectedAmountFen?: number) {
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

      if (order.status === 'PAID') {
        this.logger.log(`订单 ${orderNo} 已是 PAID，幂等跳过`);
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

      // 用户侧累计消费（会员等级匹配依据，与积分同主体）
      if (order.userId) {
        await tx.user.update({
          where: { id: order.userId },
          data: { totalPaidFen: { increment: order.totalAmountFen } },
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

      return updated;
    });

    // 客户画像异步更新（fire-and-forget）：仅覆盖现金支付单；
    // 积分/兑换卡单不走此方法（gift.service 直建 PAID），由每日 Cron 兜底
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
      },
    });

    await this.copilotTaskService.createRepurchaseForOrder({
      id: updated.id,
      contactId: updated.contactId,
      orderNo: updated.orderNo,
      source: updated.source,
      totalAmountFen: updated.totalAmountFen,
      productName: updated.product?.name ?? updated.gift?.name,
    });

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
   * 上报微信发货信息（shipOrder 后置步骤）。失败只落 wechatShippingError，不抛错不阻断发货。
   * 非微信支付单（无 paidTransactionId）或用户无 openid 时静默跳过。
   */
  private async tryUploadWechatShipping(order: {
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
  }) {
    const openid = order.user?.openid;
    if (!order.paidTransactionId || !openid) return;

    // 首次上报前设置发货消息跳转路径（幂等，进程内一次）
    await this.wechatService.setMsgJumpPath();

    const itemName = order.product?.name ?? order.gift?.name ?? '商品';
    const snapshot = (order.addressSnapshot ?? null) as { phone?: string } | null;
    try {
      if (!order.shipCompanyCode || !order.shipNo) {
        throw new Error('缺少物流公司编码或单号，无法上报微信');
      }
      const result = await this.wechatService.uploadShippingInfo({
        transactionId: order.paidTransactionId,
        openid,
        trackingNo: order.shipNo,
        expressCompany: order.shipCompanyCode,
        itemDesc: `${itemName}×${order.quantity}`.slice(0, 120),
        receiverContact: snapshot?.phone ? maskPhone(snapshot.phone) : undefined,
      });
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
    if (order.status === 'COMPLETED') return order; // 幂等
    if (order.status !== 'SHIPPED') {
      throw new Error(`订单状态为 ${order.status}，无法确认收货`);
    }

    if (order.paidTransactionId) {
      const state = await this.wechatService.getOrderShippingState(order.paidTransactionId);
      if (state === null || (state !== 3 && state !== 4)) {
        throw new Error('请先在微信确认收货弹窗中完成确认');
      }
    }

    return this.model.update({
      where: { id: order.id },
      data: { status: 'COMPLETED', confirmedAt: new Date() },
    });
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
      return this.model.update({
        where: { id: orderId },
        data: { status: 'COMPLETED', confirmedAt: new Date() },
      });
    }
    return order;
  }

  /** cron 兜底：重试上报失败的发货单（10 分钟一轮，单轮上限 20 单） */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async retryWechatShippingUpload() {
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

  async markRefunded(orderId: string, amount: number, reason: string) {
    const order = await this.model.findUnique({ where: { id: orderId } });
    if (!order) throw new Error('Order not found');
    if (order.status !== 'PAID') throw new Error(`Order status is ${order.status}, expected PAID`);

    return this.model.update({
      where: { id: orderId },
      data: {
        status: 'REFUNDING',
        refundAmountFen: amount,
        refundReason: reason,
      },
    });
  }

  async handleRefundCallback(orderNo: string) {
    const order = await this.model.findUnique({ where: { orderNo } });
    if (!order) throw new Error('Order not found');
    if (order.status === 'REFUNDED') {
      this.logger.log(`订单 ${orderNo} 已是 REFUNDED，幂等跳过`);
      return order;
    }
    if (order.status !== 'REFUNDING') {
      // 微信商户平台手动退款也会回调此 URL，本地非 REFUNDING（如 SHIPPED 在途单）时不无限报错，让微信停止重试
      this.logger.warn(`订单 ${orderNo} 状态为 ${order.status}，非 REFUNDING，忽略退款回调`);
      return order;
    }

    const updated = await this.model.update({
      where: { orderNo },
      data: {
        status: 'REFUNDED',
        refundedAt: new Date(),
      },
    });

    if (order.refundAmountFen && order.contactId) {
      await this.prisma.contact.update({
        where: { id: order.contactId },
        data: { paidAmountFen: { decrement: order.refundAmountFen } },
      });
    }
    // 用户侧累计消费对称扣减（等级依据）
    if (order.refundAmountFen && order.userId) {
      await this.prisma.user.update({
        where: { id: order.userId },
        data: { totalPaidFen: { decrement: order.refundAmountFen } },
      });
    }

    return updated;
  }
}
