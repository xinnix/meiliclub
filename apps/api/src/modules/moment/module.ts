import { Module } from '@nestjs/common';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { RedisService } from '../../shared/services/redis.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../shared/services/industry-context.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { KnowledgeModule } from '../knowledge/module';
import { WecomModule } from '../wecom/module';
import { MomentDraftService } from './services/moment-draft.service';
import { MomentLlmService } from './services/moment-llm.service';
import { MomentPublishService } from './services/moment-publish.service';

/**
 * 朋友圈草稿域（backlog Phase 3 #4：AI 生成辅助 + 人工下发，内容辅助不自动发）
 * 依赖 WecomModule（企微 API）、KnowledgeModule（文案检索）；
 * AgentResolverService/LlmClientService/RedisService/FileStorageService 上游不导出，按 wechat-kf/sidebar 先例自行 re-provide
 */
@Module({
  imports: [WecomModule, KnowledgeModule],
  providers: [
    MomentDraftService,
    MomentLlmService,
    MomentPublishService,
    AgentResolverService,

    IndustryContextService,
    LlmClientService,
    RedisService,
    FileStorageService,
  ],
  exports: [MomentDraftService],
})
export class MomentModule {}
