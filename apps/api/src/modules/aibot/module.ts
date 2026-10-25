import { Module } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { RedisService } from '../../shared/services/redis.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { AgentRuntimeModule } from '../agent-runtime/module';
import { BossAgentService } from '../agent-runtime/services/boss-agent.service';
import { AibotClientHolder } from './services/aibot-client-holder.service';
import { AibotIdentityService } from './services/aibot-identity.service';
import { AibotSessionService } from './services/aibot-session.service';
import { AibotStreamSinkService } from './services/aibot-stream-sink.service';
import { AibotChatService } from './services/aibot-chat.service';
import { AibotGatewayService } from './services/aibot-gateway.service';
import { AibotDailyReportService } from './services/aibot-daily-report.service';
import { AibotReportListener } from './services/aibot-report.listener';
import { AIBOT_STREAM_SINK_PROVIDER } from './services/aibot-stream-sink.service';

/**
 * 经营洞察机器人域（企微智能机器人 + WebSocket 长连接）。
 *
 * 职责：企微成员提问 → 身份闸门 → 复用 BossAgentService（agent 逻辑零改动）→ 流式回写。
 * 附带：订阅 AGENT_RUN_SUCCEEDED 把经营日报主动推到企微。
 *
 * 依赖说明：
 * - AgentRuntimeModule 导出 ToolRegistryService（BossAgentService 的工具集随之可用）
 * - BossAgentService 由本模块自行声明（它没有 @Cron 等单例隐患，重复声明无副作用）
 * - 机器人未配置时 Gateway 静默不连接，不影响其他模块启动
 */
@Module({
  imports: [AgentRuntimeModule],
  providers: [
    PrismaService,
    SettingsService,
    RedisService,
    AgentResolverService,
    LlmClientService,
    BossAgentService,
    AibotClientHolder,
    AibotIdentityService,
    AibotSessionService,
    AibotStreamSinkService,
    AIBOT_STREAM_SINK_PROVIDER,
    AibotChatService,
    AibotGatewayService,
    AibotDailyReportService,
    AibotReportListener,
  ],
  exports: [AibotGatewayService, AibotDailyReportService],
})
export class AibotModule {}
