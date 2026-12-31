import { Module, forwardRef } from '@nestjs/common';
import { RedisService } from '../../shared/services/redis.service';
import { ChannelController } from './rest/channel.controller';
import { ChannelService } from './services/channel.service';
import { ChannelBindingService } from './services/channel-binding.service';
import { BeauticianGuideService } from './services/beautician-guide.service';
import { ChannelPairingService } from './services/channel-pairing.service';
import { WecomDeptMappingService } from './services/wecom-dept-mapping.service';
import { StoreCouponClaimService } from './services/store-coupon-claim.service';
import { StoreVisitExpiryService } from './services/store-visit-expiry.service';
import { ChannelGuideStoresService } from './services/channel-guide-stores.service';
import { BeauticianHandoverService } from './services/beautician-handover.service';
import { StaffMonoClientService } from '../staff/services/staff-mono-client.service';
import { WecomModule } from '../wecom/module';
import { EmployeeModule } from '../employee/module';

/**
 * 渠道绑定模块（A-P3 渠道地基 + C2 到店券）：
 * - 小程序 REST：门店列表 / 我的绑定 / 换绑 / 到店券可领列表 / 领取；
 * - ChannelBindingService：绑定状态机，并被 WecomModule 加好友回调消费（活码 → 美容师绑定）；
 * - BeauticianGuideService：购后/绑店判定未加企微 + 下发个人专属活码/门店活码兜底；
 * - ChannelPairingService：美容师 ↔ 企微成员手机号配对与报表；
 * - WecomDeptMappingService：企微部门 ↔ 门店映射（区域码强化，批量活码的归属依据）；
 * - StoreCouponClaimService：到店券领取事务（券 + 绑定 + 0 元到店单）；
 * - StoreVisitExpiryService：到店单超时关单 + 券退回（cron + Redis 锁）。
 * WecomModule/EmployeeModule 以 forwardRef 引入（仅 BeauticianGuideService 消费，ChannelBindingService 零环依赖）。
 */
@Module({
  imports: [forwardRef(() => WecomModule), forwardRef(() => EmployeeModule)],
  controllers: [ChannelController],
  providers: [
    ChannelService,
    ChannelBindingService,
    BeauticianGuideService,
    ChannelPairingService,
    WecomDeptMappingService,
    StoreCouponClaimService,
    StoreVisitExpiryService,
    // 管理端「美导与门店」只读（item 124）：透传 mono guide_stores 查询
    ChannelGuideStoresService,
    BeauticianHandoverService,
    StaffMonoClientService,
    RedisService,
  ],
  exports: [
    ChannelBindingService,
    BeauticianGuideService,
    ChannelPairingService,
    WecomDeptMappingService,
    ChannelGuideStoresService,
    StoreCouponClaimService,
    BeauticianHandoverService,
  ],
})
export class ChannelModule {}
