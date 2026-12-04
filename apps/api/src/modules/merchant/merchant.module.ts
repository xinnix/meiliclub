import { Module } from '@nestjs/common';
import { MerchantService } from './services/merchant.service';
import { WechatApplymentService } from './services/wechat-applyment.service';
import { StaffMerchantController } from './rest/staff-merchant.controller';
import { MerchantNotifyController } from './rest/merchant-notify.controller';
import { StaffJwtGuard } from '../staff/guards/staff-jwt.guard';
import { SettingsService } from '../settings/settings.service';

/**
 * 商户进件（微信支付服务商模式，门店/经销商 → 特约商户）：
 * - staffapp 端点：/api/staff/merchants/**（StaffJwtGuard，草稿/提交/状态/证照上传）
 * - 微信回调：/api/merchants/wechat/applyment-notify（状态推进 + 查单兜底）
 * - admin tRPC：merchantRouter（台账/详情/同步/分账接收方）
 * StaffJwtGuard/SettingsService 按 staff 模块先例自行 re-provide（上游不导出）。
 */
@Module({
  controllers: [StaffMerchantController, MerchantNotifyController],
  providers: [MerchantService, WechatApplymentService, StaffJwtGuard, SettingsService],
  exports: [MerchantService],
})
export class MerchantModule {}
