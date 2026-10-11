import { Module } from '@nestjs/common';
import { ProductModule } from '../product/module';
import { PaymentModule } from '../payment/module';
import { MallService } from './services/mall.service';
import { CouponService } from './services/coupon.service';
import { CartService } from './services/cart.service';
import { MallController } from './rest/mall.controller';

@Module({
  imports: [ProductModule, PaymentModule],
  controllers: [MallController],
  providers: [MallService, CouponService, CartService],
})
export class MallModule {}
