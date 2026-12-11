import { Module, Provider } from '@nestjs/common';
import { ConversationModule } from '../conversation/conversation.module';
import { KnowledgeModule } from '../knowledge/module';
import { ProductModule } from '../product/module';
import { PointsModule } from '../points/module';
import { PointsService } from '../points/services/points.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../shared/services/industry-context.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { ToolRegistryService } from '../agent-runtime/services/tool-registry.service';
import { MALL_TOOL_REGISTRY } from './assistant.tokens';
import { createSelfServiceReadTools } from '../conversation/tools/self-service-read.tools';
import { AssistantController } from './rest/assistant.controller';
import { MallAssistantService } from './services/mall-assistant.service';
import { MallAgentService } from './services/mall-agent.service';
import { MallLlmKernel } from './services/mall-llm-kernel';
import { ProductContextProvider } from './services/context-provider';
import { ServiceDeskModule } from '../service-desk/module';
import { AsrConfigService } from '../../shared/services/asr-config.service';

/** 启动时向 mall 注册表登记自助读工具（仅 3 只读；无 create_package_order——能力红线物理隔离） */
const MALL_TOOLS_SETUP: Provider = {
  provide: 'MALL_TOOLS_SETUP',
  inject: [MALL_TOOL_REGISTRY, PrismaService, PointsService],
  useFactory: (registry: ToolRegistryService, prisma: PrismaService, points: PointsService) => {
    registry.register(createSelfServiceReadTools(prisma, points));
    return true;
  },
};

/**
 * 商城 AI 助手域（mall 通道）：REST + 会话适配器 + mall kernel/agent + 商品上下文。
 * 依赖方向 conversation ← assistant（引擎通道无关）；红线：仅被动接待、不自动建单、
 * sendPaymentLink 双保险强制 false（骨架禁 + persistTurn 覆写）。
 */
@Module({
  imports: [ConversationModule, KnowledgeModule, ProductModule, PointsModule, ServiceDeskModule],
  controllers: [AssistantController],
  providers: [
    MallLlmKernel,
    MallAgentService,
    ProductContextProvider,
    MallAssistantService,
    AgentResolverService,
    AsrConfigService,

    IndustryContextService,
    LlmClientService,
    { provide: MALL_TOOL_REGISTRY, useClass: ToolRegistryService },
    MALL_TOOLS_SETUP,
  ],
  exports: [],
})
export class AssistantModule {}
