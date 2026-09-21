import { Global, Module } from '@nestjs/common';
import { OrderNoService } from './order-no.service';

/** 全局提供订单号生成，供 OrderService（现金订单）与 GiftService（积分兑换）共用 */
@Global()
@Module({
  providers: [OrderNoService],
  exports: [OrderNoService],
})
export class OrderNoModule {}
