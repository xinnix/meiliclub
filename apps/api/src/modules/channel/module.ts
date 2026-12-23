import { Module } from '@nestjs/common';
import { RedisService } from '../../shared/services/redis.service';
import { ChannelController } from './rest/channel.controller';
import { ChannelService } from './services/channel.service';
import { ChannelBindingService } from './services/channel-binding.service';
import { ChannelPairingService } from './services/channel-pairing.service';
import { WecomDeptMappingService } from './services/wecom-dept-mapping.service';
import { StoreCouponClaimService } from './services/store-coupon-claim.service';
import { StoreVisitExpiryService } from './services/store-visit-expiry.service';
import { ChannelGuideStoresService } from './services/channel-guide-stores.service';
import { StaffMonoClientService } from '../staff/services/staff-mono-client.service';

/**
 * 渠道绑定模块（A-P3 渠道地基 + C2 到店券）：
 * - 小程序 REST：门店列表 / 我的绑定 / 换绑 / 到店券可领列表 / 领取；
 * - ChannelBindingService：绑定状态机，并被 WecomModule 加好友回调消费（活码 → 美容师绑定）；
 * - ChannelPairingService：美容师 ↔ 企微成员手机号配对与报表；
 * - WecomDeptMappingService：企微部门 ↔ 门店映射（区域码强化，批量活码的归属依据）；
 * - StoreCouponClaimService：到店券领取事务（券 + 绑定 + 0 元到店单）；
 * - StoreVisitExpiryService：到店单超时关单 + 券退回（cron + Redis 锁）。
 * 只依赖全局 PrismaService/EventService/SettingsService/OrderNoService；RedisService
 * 上游不导出，按 staff/moment 先例自行 re-provide。不 import WecomModule（避免加好友挂接成环）。
 */
@Module({
  controllers: [ChannelController],
  providers: [
    ChannelService,
    ChannelBindingService,
    ChannelPairingService,
    WecomDeptMappingService,
    StoreCouponClaimService,
    StoreVisitExpiryService,
    // 管理端「美导与门店」只读（item 124）：透传 mono guide_stores 查询
    ChannelGuideStoresService,
    StaffMonoClientService,
    RedisService,
  ],
  exports: [
    ChannelBindingService,
    ChannelPairingService,
    WecomDeptMappingService,
    ChannelGuideStoresService,
  ],
})
export class ChannelModule {}
