import { Module, forwardRef } from '@nestjs/common';
import { WecomController } from './rest/wecom.controller';
import { WecomApiService } from './services/wecom-api.service';
import { WecomCryptoService } from './services/wecom-crypto.service';
import { WecomConfigService } from './services/wecom-config.service';
import { WecomMessageService } from './services/wecom-message.service';
import { WecomEventService } from './services/wecom-event.service';
import { ExternalContactService } from './services/external-contact.service';
import { OneidMergeService } from './services/oneid-merge.service';
import { ContactWayService } from './services/contact-way.service';
import { WelcomeMessageService } from './services/welcome-message.service';
import { WelcomeBenefitService } from './services/welcome-benefit.service';
import { WecomStaffReportPushListener } from './services/wecom-staff-report-push.listener';
import { RedisService } from '../../shared/services/redis.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { ChannelModule } from '../channel/module';
import { WechatKfModule } from '../wechat-kf/module';
import { AcquisitionLinkModule } from '../acquisitionlink/module';

@Module({
  imports: [
    forwardRef(() => ChannelModule),
    forwardRef(() => WechatKfModule),
    forwardRef(() => AcquisitionLinkModule),
  ],
  controllers: [WecomController],
  providers: [
    WecomApiService,
    WecomCryptoService,
    WecomConfigService,
    WecomMessageService,
    WecomEventService,
    ExternalContactService,
    OneidMergeService,
    ContactWayService,
    WelcomeMessageService,
    WelcomeBenefitService,
    WecomStaffReportPushListener, // M4-B 员工日报推送（订阅 STAFF_DAILY_REPORT_READY，通道侧单向依赖事件常量）
    AgentResolverService,
    RedisService,
    LlmClientService,
  ],
  exports: [
    WecomApiService,
    WecomCryptoService,
    WecomConfigService,
    WecomEventService,
    ExternalContactService,
    OneidMergeService,
    ContactWayService,
  ],
})
export class WecomModule {}
