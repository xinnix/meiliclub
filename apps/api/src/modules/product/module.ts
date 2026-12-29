import { Module } from '@nestjs/common';
import { ServiceDeskModule } from '../service-desk/module';
import { ProductService } from './services/product.service';
import { InventoryService } from './services/inventory.service';
import { OrderService } from './services/order.service';
import { RecommendationService } from './services/recommendation.service';
import { ProductController } from './rest/product.controller';
import { PointsModule } from '../points/module';
import { TaskModule } from '../task/module';
import { WechatModule } from '../wechat/wechat.module';
import { CustomerProfileModule } from '../customer-profile/customer-profile.module';
import { SettlementModule } from '../settlement/settlement.module';
import { ChannelModule } from '../channel/module';

@Module({
  imports: [
    ServiceDeskModule,
    PointsModule, // OrderService 支付发分钩子依赖 PointsService
    TaskModule, // OrderService 发货履约钩子依赖 CopilotTaskService
    WechatModule, // OrderService 发货上报微信依赖 WechatService
    CustomerProfileModule, // OrderService 支付钩子触发客户画像更新
    SettlementModule, // OrderService COMPLETED 旁路幂等落分账流水
    ChannelModule, // OrderService 下单事务内执行好友分享门店/美容师归属继承
  ],
  controllers: [ProductController],
  providers: [ProductService, OrderService, RecommendationService, InventoryService],
  exports: [ProductService, OrderService, InventoryService],
})
export class ProductModule {}
