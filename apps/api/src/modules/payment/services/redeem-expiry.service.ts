import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderService } from '../../product/services/order.service';
import { WechatPayService } from './wechat-pay.service';

/**
 * 积分换购单超时关单 Cron。
 * 范围仅限 POINTS_REDEEM + PENDING——换购单建单时预占了积分与库存，超时必须释放；
 * 普通 PENDING 单无预占，通用关单后置独立项。
 * 关单前先查微信侧支付状态：NOTPAY/CLOSED 才关，防「关单与支付回调并发」（微信侧已付则
 * 跳过留给回调入账）；查询失败保守跳过本轮，支付未配置（本地环境）视为不可能在途直接关。
 * 独立服务落 PaymentModule：PaymentModule 已引入 ProductModule（OrderService），
 * 反向（ProductModule 引 PaymentModule）会成环，故不能把 cron 放 OrderService 内。
 */
@Injectable()
export class RedeemExpiryService {
  private readonly logger = new Logger(RedeemExpiryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wechatPayService: WechatPayService,
    private readonly orderService: OrderService,
  ) {}

  /** 10 分钟一轮，单轮上限 20 单（同 retryWechatShippingUpload 节奏） */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async cancelExpiredRedeemOrders() {
    const orders = await this.prisma.order.findMany({
      where: {
        source: 'POINTS_REDEEM',
        status: 'PENDING',
        expireAt: { lt: new Date(Date.now() - 5 * 60 * 1000) }, // 避开支付进行中
      },
      select: { id: true, orderNo: true },
      take: 20,
    });

    for (const order of orders) {
      try {
        let wechatClosed: boolean;
        try {
          const pay = await this.wechatPayService.queryOrder(order.orderNo);
          if (pay.status === 'SUCCESS') {
            // 已支付但回调未达：不关单，记警告留人工/回调排查
            this.logger.warn(
              `换购单 ${order.orderNo} 微信侧已支付（${pay.transactionId}）但未入账，跳过关单`,
            );
            continue;
          }
          wechatClosed = pay.status === 'NOTPAY' || pay.status === 'CLOSED';
        } catch (error: any) {
          const msg = String(error?.message || '');
          // 支付未配置（本地环境不可能有支付在途）、或微信侧无此单
          // （从未成功 prepay/账单已超期清理）→ 均不可能有支付在途，直接关；
          // 其余查询失败（网络等）保守跳过本轮
          if (!msg.includes('微信支付未配置') && !msg.includes('订单不存在')) throw error;
          wechatClosed = true;
        }
        if (!wechatClosed) continue;

        await this.orderService.cancelExpiredRedeemOrder(order.id);
      } catch (error) {
        this.logger.warn(
          `换购单 ${order.orderNo} 超时关单失败: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }
}
