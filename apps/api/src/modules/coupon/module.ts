import { Module } from '@nestjs/common';
import { MarketingModule } from '../marketing/module';
import { CouponGrantService } from './services/coupon-grant.service';

/**
 * 兑换卡模块（M4）。
 *
 * admin tRPC 路由（trpc/coupon.router.ts）基于 ctx.prisma；
 * 发卡/兑换服务分别挂在 sidebar（SidebarCouponService）与 mall（CouponService）。
 * 券发放触达单服务（CouponGrantService，item 35「不领不入账」）在本模块声明，
 * 用户侧 REST 端点在 mall 控制器（复用 MallController 鉴权模式）；
 * grantToUsers（ADMIN_BATCH 批量发券，二期）经 trpc.ts setter 注册给 admin 路由，
 * 站外通知复用 MarketingGrantNotifyService（imports MarketingModule，无环）。
 */
@Module({
  imports: [MarketingModule], // exports MarketingGrantNotifyService（grantToUsers 站外通知）
  providers: [CouponGrantService],
  exports: [CouponGrantService],
})
export class CouponModule {}
