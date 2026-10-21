import { Module } from '@nestjs/common';
import { ConversationModule } from '../conversation/conversation.module';
import { KnowledgeModule } from '../knowledge/module';
import { MomentModule } from '../moment/module';
import { WecomModule } from '../wecom/module';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../shared/services/industry-context.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { RedisService } from '../../shared/services/redis.service';
import { ContentTaskService } from './services/content-task.service';

/**
 * 内容任务域（F10 P2：内容生产作业 + 分发闸门 + 转朋友圈草稿；P3:卡片组生成 + 公域派发）
 * 依赖：KnowledgeModule（文案检索）、MomentModule（草稿创建，MomentDraftService 已导出）、
 * ConversationModule（KfComplianceService 已导出，内容合规共用词表）、
 * WecomModule（WecomApiService 已导出，公域派发的企微应用消息通知）；
 * AgentResolverService/LlmClientService/RedisService 上游不导出，按 moment/sidebar 先例自行 re-provide。
 */
@Module({
  imports: [KnowledgeModule, MomentModule, ConversationModule, WecomModule],
  providers: [
    ContentTaskService,
    AgentResolverService,
    IndustryContextService,
    LlmClientService,
    RedisService,
  ],
})
export class ContentModule {}
