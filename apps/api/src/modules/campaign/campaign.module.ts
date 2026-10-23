import { Module } from '@nestjs/common';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { CustomerModule } from '../customer/customer.module';
import { WecomModule } from '../wecom/module';
import { CampaignService } from './services/campaign.service';
import { CampaignDispatchService } from './services/campaign-dispatch.service';

/**
 * 计划性群发（PRD F11）：Segment 分群 → 预检 → 排期 → 企微群发任务 → 回执。
 * imports CustomerModule 复用 SegmentQueryService 单例（DSL→SQL 执行器）、
 * WecomModule 复用 WecomApiService（add_msg_template/回执/临时素材，moment 同款）；
 * FileStorageService 上游不导出，按 moment 先例自行 re-provide。
 *
 * @Cron 铁律：CampaignDispatchService 的两个 Cron 只在本模块 providers 声明这一次
 * （重复 providers = 多实例多次触发，moment/customer-profile 先例）。
 */
@Module({
  imports: [CustomerModule, WecomModule],
  providers: [CampaignService, CampaignDispatchService, FileStorageService],
  exports: [CampaignService],
})
export class CampaignModule {}
