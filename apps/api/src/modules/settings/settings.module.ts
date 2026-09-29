import { Global, Module } from '@nestjs/common';
import { SettingsService } from './settings.service';

/**
 * 全局模块：提供 SettingsService（平台参数内存缓存读取层，get() 含
 * DB → env → derived 三层兜底）。
 *
 * 历史注记（2026-09-29）：本模块曾以 `{ provide: ConfigService, useClass:
 * SettingsAwareConfigService }` 全局覆盖 ConfigService，实测在 Nest 中
 * 「业务模块注入」与「AppModule 层 app.get」命中不同实例（同 token 双全局
 * provider 的解析语义分裂），已废弃。业务配置读取请显式注入 SettingsService，
 * 详见 docs/dev/settings-config-injection-refactor.md。
 */
@Global()
@Module({
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
