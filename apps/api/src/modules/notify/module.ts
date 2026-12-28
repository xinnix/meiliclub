import { Module, forwardRef } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { NotifyService } from './notify.service';
import { ProfitSharingNotifyService } from './profit-sharing-notify.service';
import { NotificationListener } from './notification.listener';
import { WecomAppMessageSender } from './wecom-app-message.sender';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { StaffMonoClientService } from '../staff/services/staff-mono-client.service';

/**
 * 通知中心模块（2026-12-21 P0：员工企微应用消息推送）。
 * - NotifyService：dispatch / handleEvent / retryOne / retryFailed（@Cron）/ testSend；
 * - WecomAppMessageSender：message/send 模板卡片（text_notice，点击跳 staffapp）；
 * - NotificationListener：@OnEvent(EVENT_RECEIVED) 消费 channel.beautician_bound。
 * 依赖全局 PrismaService/SettingsService/EventService，仅显式 import WecomModule 取 WecomApiService；
 * FileStorageService（卡片头像转存）与 StaffMonoClientService（mono 统一推送，无状态）按先例直接 re-provide，
 * 避免 import StaffModule 形成 SettlementModule → NotifyModule → StaffModule → SettlementModule 循环 DI。
 * 构造期不连外部（boot-smoke 全图编译安全）。
 */
@Module({
  // SettlementModule ← … ← WechatKfModule ← WecomModule 存在循环依赖链路，forwardRef 延迟求值。
  imports: [forwardRef(() => WecomModule)],
  providers: [
    NotifyService,
    ProfitSharingNotifyService,
    WecomAppMessageSender,
    NotificationListener,
    FileStorageService,
    StaffMonoClientService,
  ],
  exports: [NotifyService, ProfitSharingNotifyService],
})
export class NotifyModule {}
