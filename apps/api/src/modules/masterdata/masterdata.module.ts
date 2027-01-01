import { Global, Module } from '@nestjs/common';
import { MasterDataGuardService } from './master-data-guard.service';

/**
 * 主数据托管模式（item 234）全局模块：
 * 提供 MasterDataGuardService（读全局 SettingsService 单例，切换即时生效）。
 */
@Global()
@Module({
  providers: [MasterDataGuardService],
  exports: [MasterDataGuardService],
})
export class MasterDataModule {}
