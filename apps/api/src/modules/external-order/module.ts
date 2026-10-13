import { Module } from '@nestjs/common';
import { PointsModule } from '../points/module';
import { CustomerProfileModule } from '../customer-profile/customer-profile.module';
import { ExternalOrderService } from './services/external-order.service';
import { ExternalOrderAdminController } from './rest/external-order.admin.controller';
import { ExternalOrderController } from './rest/external-order.controller';

/**
 * 公域订单域（MVP 缺口包①）：抖店订单 Excel 导入白名单 + 小程序订单号核销领积分。
 * tRPC 路由（admin 只读）用 ctx.prisma 直查，无需 service 注入。
 */
@Module({
  imports: [PointsModule, CustomerProfileModule],
  controllers: [ExternalOrderAdminController, ExternalOrderController],
  providers: [ExternalOrderService],
})
export class ExternalOrderModule {}
