import { Module } from '@nestjs/common';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { IndustryContextService } from '../../shared/services/industry-context.service';
import { TagDefModule } from '../tag-def/tag-def.module';
import { SegmentQueryService } from './services/segment-query.service';
import { SegmentCompileService } from './services/segment-compile.service';

/**
 * 客户域（PRD F11）：自然语言客户分群。
 * SegmentQueryService 是 DSL→SQL 执行器（Segment/Campaign 共用的查询面）；
 * SegmentCompileService 是 NL→DSL 编译器（customer_segment 场景，LLM 只产配置不执行）。
 * SettingsService 来自 @Global 的 SettingsModule（IndustryContextService 依赖自动解析）。
 */
@Module({
  imports: [TagDefModule],
  providers: [
    SegmentQueryService,
    SegmentCompileService,
    AgentResolverService,
    LlmClientService,
    IndustryContextService,
  ],
  exports: [SegmentQueryService, SegmentCompileService],
})
export class CustomerModule {}
