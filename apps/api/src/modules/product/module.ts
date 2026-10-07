import { Module } from '@nestjs/common';
import { ProductService } from './services/product.service';
import { OrderService } from './services/order.service';
import { ProductController } from './rest/product.controller';
import { PointsModule } from '../points/module';
import { TaskModule } from '../task/module';
import { WechatModule } from '../wechat/wechat.module';

@Module({
  imports: [
    PointsModule, // OrderService 支付发分钩子依赖 PointsService
    TaskModule, // OrderService 发货履约钩子依赖 CopilotTaskService
    WechatModule, // OrderService 发货上报微信依赖 WechatService
  ],
  controllers: [ProductController],
  providers: [ProductService, OrderService],
  exports: [ProductService, OrderService],
})
export class ProductModule {}
