import { Module } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { PointsModule } from '../points/module';
import { SidebarModule } from '../sidebar/module';
import { PointsService } from '../points/services/points.service';
import { SidebarProfileService } from '../sidebar/services/sidebar-profile.service';
import { AgentChatController } from './rest/agent-chat.controller';
import { BossAgentService } from './services/boss-agent.service';
import { ToolRegistryService } from './services/tool-registry.service';
import { createSalesTools } from './tools/sales.tools';
import { createProductTools } from './tools/product.tools';
import { createUserTools } from './tools/user.tools';
import { createCustomerTools } from './tools/customer.tools';

/**
 * Agent 运行时域：业务工具注册表（MCP 形状）+ 老板经营洞察 Agent + 统一工具循环内核。
 * 工具全部只读查询；BossAgent/KF/mall 三场景经 runToolLoop 消费注册表（OpenAI tools 协议）。
 */
export const AGENT_RUNTIME_TOOLS_SETUP = 'AGENT_RUNTIME_TOOLS_SETUP';

@Module({
  imports: [PointsModule, SidebarModule],
  controllers: [AgentChatController],
  providers: [
    ToolRegistryService,
    BossAgentService,
    AgentResolverService,
    LlmClientService,
    {
      provide: AGENT_RUNTIME_TOOLS_SETUP,
      inject: [ToolRegistryService, PrismaService, PointsService, SidebarProfileService],
      useFactory: (
        registry: ToolRegistryService,
        prisma: PrismaService,
        pointsService: PointsService,
        sidebarProfileService: SidebarProfileService,
      ) => {
        registry.register([
          ...createSalesTools(prisma),
          ...createProductTools(prisma),
          ...createUserTools(prisma, pointsService),
          ...createCustomerTools(prisma, sidebarProfileService),
        ]);
        return true;
      },
    },
  ],
  exports: [ToolRegistryService],
})
export class AgentRuntimeModule {}
