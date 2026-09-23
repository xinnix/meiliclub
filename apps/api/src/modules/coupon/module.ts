import { Module } from '@nestjs/common';

/**
 * 兑换卡模块（M4）。
 *
 * 无 Nest provider：admin tRPC 路由（trpc/coupon.router.ts）基于 ctx.prisma；
 * 发卡/兑换服务分别挂在 sidebar（SidebarCouponService）与 mall（CouponService）。
 */
@Module({})
export class CouponModule {}
