import { Module } from '@nestjs/common';
import { WechatPayService } from './services/wechat-pay.service';
import { OrderExpiryService } from './services/order-expiry.service';
import { PaymentController } from './rest/payment.controller';
import { RedisService } from '../../shared/services/redis.service';
import { ProductModule } from '../product/module';
import { WechatPayPartnerClientModule } from './partner-client.module';

@Module({
  imports: [
    WechatPayPartnerClientModule,
    ProductModule, // 支付回调需要 OrderService 做入账编排；超时关单 Cron 需要 cancelExpiredRedeemOrder/cancelExpiredOrder（回补编排在其内部经 PointsService 完成）
  ],
  controllers: [PaymentController],
  providers: [WechatPayService, OrderExpiryService, RedisService],
  exports: [WechatPayService, WechatPayPartnerClientModule],
})
export class PaymentModule {}
