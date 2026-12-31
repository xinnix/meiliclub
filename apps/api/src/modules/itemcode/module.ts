import { Module } from '@nestjs/common';
import { ChannelModule } from '../channel/module';
import { PointsModule } from '../points/module';
import { ItemcodeAppController } from './rest/itemcode-app.controller';
import { ItemcodeOpenController } from './rest/itemcode-open.controller';
import { ItemcodeClientService } from './services/itemcode-client.service';
import { ItemcodeClaimService } from './services/itemcode-claim.service';
import { ItemcodeDictSyncService } from './services/itemcode-dict-sync.service';
import { ItemcodePointsService } from './services/itemcode-points.service';
import { ItemcodeCategoryService } from './services/itemcode-category.service';
import { PersonMasterSyncService } from './services/person-master-sync.service';
import { ItemcodeDictSyncSchedule } from './schedule/itemcode-dict-sync.schedule';
import { ItemcodeClaimRetrySchedule } from './schedule/itemcode-claim-retry.schedule';
import { PersonMasterReconcileSchedule } from './schedule/person-master-reconcile.schedule';

/**
 * 一物一码中台对接（luolifen-mono /open/mall/*）。
 * SettingsModule/EventModule 是全局模块（SettingsService/EventService 直接注入）。
 * 契约与凭据见 @meiliclub/shared open-mall-contract 与平台参数 itemcode 组；
 * 字典同步的缓存表（channel_dealers / channel_store_staff / itemcode_products）是
 * A-P3 渠道模块的未来实体，本模块只负责写入，不做绑定/归因。
 * 领取编排（ItemcodeClaimService）依赖 PointsModule 的积分记账（先核销后发分）、
 * ChannelModule 的绑定状态机（G4 扫码绑店钩子，不覆盖已有门店）；
 * REST：itemcode/code/* 是小程序扫码旅程，itemcode/open/* 是中台反向通知入站。
 */
@Module({
  imports: [ChannelModule, PointsModule],
  controllers: [ItemcodeAppController, ItemcodeOpenController],
  providers: [
    ItemcodeClientService,
    ItemcodeDictSyncService,
    ItemcodePointsService,
    ItemcodeCategoryService,
    ItemcodeClaimService,
    PersonMasterSyncService,
    ItemcodeDictSyncSchedule,
    ItemcodeClaimRetrySchedule,
    PersonMasterReconcileSchedule,
  ],
  exports: [
    ItemcodeClientService,
    ItemcodeDictSyncService,
    ItemcodeClaimService,
    PersonMasterSyncService,
  ],
})
export class ItemcodeModule {}
