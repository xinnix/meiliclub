import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderService } from '../../product/services/order.service';
import { WechatPayService } from './wechat-pay.service';

/**
 * 订单超时关单 Cron（10 分钟一轮，单轮各段上限 20 单）。
 * 两段范围：
 * ① 积分换购单（POINTS_REDEEM）——建单时预占了积分与礼品库存，超时必须释放（含回补编排）；
 * ② 普通 PENDING 单（KF_SESSION/MINIAPP/STORE）——建单已按 OrderItem.stockReserved 预占商品库存，
 *    关单做状态收敛 + 事件打点，并按 stockReserved=true 的行回补库存（写 RESTORE 流水）。
 * 关单前先查微信侧支付状态：NOTPAY/CLOSED 才关，防「关单与支付回调并发」（微信侧已付则
 * 跳过留给回调入账）；查询失败保守跳过本轮，支付未配置（本地环境）视为不可能在途直接关。
 * 独立服务落 PaymentModule：PaymentModule 已引入 ProductModule（OrderService），
 * 反向（ProductModule 引 PaymentModule）会成环，故不能把 cron 放 OrderService 内。
 */
@Injectable()
export class OrderExpiryService {
  private readonly logger = new Logger(OrderExpiryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wechatPayService: WechatPayService,
    private readonly orderService: OrderService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async cancelExpiredOrders() {
    await this.expireRedeemOrders();
    await this.expirePlainOrders();
  }

  /** 段①：换购单超时关单（有预占，走含积分/库存回补的编排） */
  private async expireRedeemOrders() {
    const orders = await this.prisma.order.findMany({
      where: {
        source: 'POINTS_REDEEM',
        status: 'PENDING',
        expireAt: { lt: new Date(Date.now() - 5 * 60 * 1000) }, // 避开支付进行中
      },
      select: { id: true, orderNo: true, paySubMchid: true },
      take: 20,
    });

    for (const order of orders) {
      try {
        if (!(await this.ensureWechatClosed(order.orderNo, '换购单', order.paySubMchid))) continue;
        await this.orderService.cancelExpiredRedeemOrder(order.id);
      } catch (error) {
        this.logger.warn(
          `换购单 ${order.orderNo} 超时关单失败: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  /** 段②：普通 PENDING 单（KF 建单/小程序下单/门店收银台单；已预占库存，关单按 stockReserved 回补）超时关单 */
  private async expirePlainOrders() {
    const orders = await this.prisma.order.findMany({
      where: {
        source: { in: ['KF_SESSION', 'MINIAPP', 'STORE'] },
        status: 'PENDING',
        expireAt: { lt: new Date(Date.now() - 5 * 60 * 1000) },
      },
      select: { id: true, orderNo: true, paySubMchid: true },
      take: 20,
    });

    for (const order of orders) {
      try {
        if (!(await this.ensureWechatClosed(order.orderNo, '订单', order.paySubMchid))) continue;
        await this.orderService.cancelExpiredOrder(order.id);
      } catch (error) {
        this.logger.warn(
          `订单 ${order.orderNo} 超时关单失败: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  /**
   * 关单前微信侧支付状态预检：返回 true = 确认可关（NOTPAY/CLOSED，或不可能有在途支付）。
   * SUCCESS（已付未入账）记警告返回 false，留给回调；其余查询失败保守返回 false 跳过本轮。
   */
  private async ensureWechatClosed(
    orderNo: string,
    label: string,
    paySubMchid?: string | null,
  ): Promise<boolean> {
    try {
      // partner 模式按订单快照定位历史收款特约商户号，防止切换配置后查不到老单
      const pay = await this.wechatPayService.queryOrder(
        orderNo,
        paySubMchid ? { subMchid: paySubMchid } : undefined,
      );
      if (pay.status === 'SUCCESS') {
        // 已支付但回调未达：不关单，记警告留人工/回调排查
        this.logger.warn(
          `${label} ${orderNo} 微信侧已支付（${pay.transactionId}）但未入账，跳过关单`,
        );
        return false;
      }
      return pay.status === 'NOTPAY' || pay.status === 'CLOSED';
    } catch (error: any) {
      const msg = String(error?.message || '');
      // 支付未配置（本地环境不可能有支付在途）、或微信侧无此单
      // （从未成功 prepay/账单已超期清理）→ 均不可能有支付在途，直接关；
      // 其余查询失败（网络等）保守跳过本轮
      if (!msg.includes('微信支付未配置') && !msg.includes('订单不存在')) throw error;
      return true;
    }
  }
}
