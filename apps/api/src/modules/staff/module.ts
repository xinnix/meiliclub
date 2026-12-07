import { Module } from '@nestjs/common';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { RedisService } from '../../shared/services/redis.service';
import { ToolRegistryService } from '../agent-runtime/services/tool-registry.service';
import { StaffJwtGuard } from './guards/staff-jwt.guard';
import { StaffAuthController } from './rest/staff-auth.controller';
import { StaffChatController } from './rest/staff-chat.controller';
import { StaffOrdersController } from './rest/staff-orders.controller';
import { StaffAgentService } from './services/staff-agent.service';
import { StaffMonoClientService } from './services/staff-mono-client.service';
import { StaffSessionService } from './services/staff-session.service';
import { StaffStoreVisitService } from './services/staff-store-visit.service';
import { buildStaffMonoTools } from './tools/staff-mono.tools';
import { STAFF_TOOL_REGISTRY } from './staff.tokens';

/**
 * 员工端接入（staffapp / STAFFAPP 渠道，拆分方案 §3/§4.5/§5.3）：
 * - 员工票换会话：POST /api/staff/auth/exchange（staffapp mall.ts 消费，裸响应形状）
 * - 对话：POST /api/staff/chat/stream（SSE 主路径）+ POST /api/staff/chat（同步兜底）
 * - 到店券核销：GET /api/staff/orders/by-code/:token + POST /api/staff/orders/:id/fulfill（C2）
 * - 工具：staff 独立注册表（STAFF_TOOL_REGISTRY）只注册员工只读查询，
 *   与 agent-runtime 的 admin 注册表物理隔离；出站签名查一物一码 /open/mall/query/*。
 * AgentResolverService/LlmClientService/RedisService 上游不导出，
 * 按 wechat-kf/sidebar/moment 先例自行 re-provide；LlmTraceModule 是全局模块直接注入。
 */
@Module({
  controllers: [StaffAuthController, StaffChatController, StaffOrdersController],
  providers: [
    StaffSessionService,
    StaffMonoClientService,
    StaffStoreVisitService,
    StaffJwtGuard,
    {
      provide: STAFF_TOOL_REGISTRY,
      useFactory: (monoClient: StaffMonoClientService) => {
        const registry = new ToolRegistryService();
        registry.register(buildStaffMonoTools(monoClient));
        return registry;
      },
      inject: [StaffMonoClientService],
    },
    StaffAgentService,
    // re-provide（上游不导出，wechat-kf/sidebar 先例）
    AgentResolverService,
    LlmClientService,
    RedisService,
  ],
  exports: [StaffSessionService],
})
export class StaffModule {}
