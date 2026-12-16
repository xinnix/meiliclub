import { Module } from '@nestjs/common';
import { WechatPayPartnerClient } from './services/wechat-pay-partner-client.service';

/**
 * 服务商公共客户端独立模块：PaymentModule 与 SettlementModule 共用同一实例，
 * 避免 PaymentModule ↔ SettlementModule 的循环依赖（本模块只依赖全局 SettingsService）。
 */
@Module({
  providers: [WechatPayPartnerClient],
  exports: [WechatPayPartnerClient],
})
export class WechatPayPartnerClientModule {}
