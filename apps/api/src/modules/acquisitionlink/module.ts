import { Module, forwardRef } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { NotifyModule } from '../notify/module';
import { AcquisitionLinkService } from './services/acquisition-link.service';
import { AcquisitionLinkNotifyService } from './services/acquisition-notify.service';
import { AcquisitionLinkCallbackService } from './services/acquisition-link-callback.service';

/**
 * 获客助手获客链接模块（活动/渠道维度加好友链接）。
 * - AcquisitionLinkService：CRUD + 企微 customer_acquisition 接口封装 + 归因短码
 * - AcquisitionLinkNotifyService：额度告警/链接失效通知（复用通知中心 + 经营日报接收人）
 * - AcquisitionLinkCallbackService：customer_acquisition 回调事件分发（WecomController 调用）
 * 与 WecomModule 互相 forwardRef（WecomController 需要回调分发；本模块需要 WecomApiService）。
 */
@Module({
  imports: [forwardRef(() => WecomModule), NotifyModule],
  providers: [AcquisitionLinkService, AcquisitionLinkNotifyService, AcquisitionLinkCallbackService],
  exports: [AcquisitionLinkService, AcquisitionLinkNotifyService, AcquisitionLinkCallbackService],
})
export class AcquisitionLinkModule {}
