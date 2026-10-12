import { Module } from '@nestjs/common';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { PipelineAssistantService } from './services/pipeline-assistant.service';

/** 接待管线域：管线编辑 AI 助手（LLM 只产配置不执行）；KF_TOOL_REGISTRY 由 WechatKfModule 提供经 ctx.app.get 解析 */
@Module({
  providers: [PipelineAssistantService, AgentResolverService, LlmClientService],
  exports: [PipelineAssistantService],
})
export class AgentPipelineModule {}
