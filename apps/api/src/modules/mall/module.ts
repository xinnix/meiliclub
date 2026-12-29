import { Module } from '@nestjs/common';
import { ProductModule } from '../product/module';
import { PaymentModule } from '../payment/module';
import { CouponModule } from '../coupon/module';
import { PointsModule } from '../points/module';
import { SettlementModule } from '../settlement/settlement.module';
import { ChannelModule } from '../channel/module';
import { MallService } from './services/mall.service';
import { CouponService } from './services/coupon.service';
import { CartService } from './services/cart.service';
import { MallController } from './rest/mall.controller';

@Module({
  // CouponModule：发放触达单服务（item 35）；PointsModule：积分到账通知单服务（二期 item 43）；ChannelModule：购后加美容师企微引导 + 到店单取消退回待选门店
  imports: [
    ProductModule,
    PaymentModule,
    CouponModule,
    PointsModule,
    SettlementModule,
    ChannelModule,
  ],
  controllers: [MallController],
  providers: [MallService, CouponService, CartService],
})
export class MallModule {}
