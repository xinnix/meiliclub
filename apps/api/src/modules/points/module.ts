import { Module } from '@nestjs/common';
import { PointsService } from './services/points.service';
import { PointsNoticeService } from './services/points-notice.service';
import { GiftService } from './services/gift.service';
import { MembershipService } from './services/membership.service';
import { RedisService } from '../../shared/services/redis.service';
import { PointsController } from './rest/points.controller';
import { GiftController } from './rest/gift.controller';

/**
 * 积分商城模块：记账（PointsService）、礼品兑换编排（GiftService）、
 * 等级解析（MembershipService）+ 小程序 REST。
 * 仅依赖全局的 PrismaService/OrderNoService，可被 ProductModule 安全引入（无环）。
 */
@Module({
  controllers: [PointsController, GiftController],
  providers: [PointsService, PointsNoticeService, GiftService, MembershipService, RedisService],
  exports: [PointsService, PointsNoticeService, GiftService, MembershipService],
})
export class PointsModule {}
