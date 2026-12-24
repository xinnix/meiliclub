import { Module } from '@nestjs/common';
import { MerchantService } from './services/merchant.service';
import { WechatApplymentService } from './services/wechat-applyment.service';
import { StaffMerchantController } from './rest/staff-merchant.controller';
import { MerchantNotifyController } from './rest/merchant-notify.controller';
import { StaffJwtGuard } from '../staff/guards/staff-jwt.guard';
import { StaffSessionService } from '../staff/services/staff-session.service';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { RedisService } from '../../shared/services/redis.service';

/**
 * 商户进件（微信支付服务商模式，门店/经销商 → 特约商户）：
 * - staffapp 端点：/api/staff/merchants/**（StaffJwtGuard，草稿/提交/状态/证照上传）
 * - 微信回调：/api/merchants/wechat/applyment-notify（状态推进 + 查单兜底）
 * - admin tRPC：merchantRouter（台账/详情/同步/分账接收方）
 * StaffJwtGuard/FileStorageService/RedisService 按先例自行 re-provide（上游不导出）。
 * SettingsService 来自 @Global 的 SettingsModule，禁止在本模块 providers 重复声明（否则会产生互不同步的第二份缓存）。
 */
@Module({
  controllers: [StaffMerchantController, MerchantNotifyController],
  providers: [
    MerchantService,
    WechatApplymentService,
    StaffJwtGuard,
    StaffSessionService,
    FileStorageService,
    RedisService,
  ],
  exports: [MerchantService],
})
export class MerchantModule {}
