import { Module } from '@nestjs/common';
import { ItemcodeClientService } from './services/itemcode-client.service';
import { ItemcodeDictSyncService } from './services/itemcode-dict-sync.service';
import { ItemcodeDictSyncSchedule } from './schedule/itemcode-dict-sync.schedule';

/**
 * 一物一码中台对接（luolifen-mono /open/mall/*）。
 * SettingsModule 是全局模块（SettingsService 直接注入），无需显式 import。
 * 契约与凭据见 @meiliclub/shared open-mall-contract 与平台参数 itemcode 组；
 * 字典同步的缓存表（channel_dealers / channel_store_staff / itemcode_products）是
 * A-P3 渠道模块的未来实体，本模块只负责写入，不做绑定/归因。
 */
@Module({
  providers: [ItemcodeClientService, ItemcodeDictSyncService, ItemcodeDictSyncSchedule],
  exports: [ItemcodeClientService, ItemcodeDictSyncService],
})
export class ItemcodeModule {}
