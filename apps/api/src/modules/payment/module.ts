import { Module } from '@nestjs/common';
import { WechatPayService } from './services/wechat-pay.service';
import { RedeemExpiryService } from './services/redeem-expiry.service';
import { PaymentController } from './rest/payment.controller';
import { RedisService } from '../../shared/services/redis.service';
import { ProductModule } from '../product/module';

@Module({
  imports: [
    ProductModule, // 支付回调需要 OrderService 做入账编排；换购关单 Cron 需要 cancelExpiredRedeemOrder（积分/库存回补在其内部经 PointsService 完成）
  ],
  controllers: [PaymentController],
  providers: [WechatPayService, RedeemExpiryService, RedisService],
  exports: [WechatPayService],
})
export class PaymentModule {}
