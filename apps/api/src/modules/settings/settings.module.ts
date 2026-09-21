import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SettingsAwareConfigService } from './settings-aware-config.service';
import { SettingsService } from './settings.service';

/**
 * 全局模块：提供 SettingsService，并以 SettingsAwareConfigService
 * 覆盖全局 ConfigService（DB 优先 → env 兜底）。
 *
 * 注册顺序关键：必须在 AppModule.imports 中位于 ConfigModule.forRoot **之前**——
 * Nest 按全局模块注册顺序解析同 token 的 provider，先注册的命中。
 */
@Global()
@Module({
  providers: [SettingsService, { provide: ConfigService, useClass: SettingsAwareConfigService }],
  exports: [SettingsService, ConfigService],
})
export class SettingsModule {}
