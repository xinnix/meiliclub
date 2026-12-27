import { Module } from '@nestjs/common';
import { ConversationModule } from '../conversation/conversation.module';
import { ContactMemoryModule } from '../contact-memory/contact-memory.module';
import { ServiceDeskModule } from '../service-desk/module';
import { PointsModule } from '../points/module';
import { SettlementModule } from '../settlement/settlement.module';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { AsrConfigService } from '../../shared/services/asr-config.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { RedisService } from '../../shared/services/redis.service';
import { ToolRegistryService } from '../agent-runtime/services/tool-registry.service';
import { StaffJwtGuard } from './guards/staff-jwt.guard';
import { StaffAsrController } from './rest/staff-asr.controller';
import { StaffAuthController } from './rest/staff-auth.controller';
import { StaffChatController } from './rest/staff-chat.controller';
import { StaffOrdersController } from './rest/staff-orders.controller';
import { StaffHealthController } from './rest/staff-health.controller';
import { StaffGuideOverviewController } from './rest/staff-guide-overview.controller';
import { StaffInfoController } from './rest/staff-info.controller';
import { StaffContentController } from './rest/staff-content.controller';
import { StaffTasksController } from './rest/staff-tasks.controller';
import { StaffPointsController } from './rest/staff-points.controller';
import { StaffPerformanceController } from './rest/staff-performance.controller';
import { StaffCustomersController } from './rest/staff-customers.controller';
import { ItemcodeEventsController } from './rest/itemcode-events.controller';
import { StaffWecomSessionController } from './rest/staff-wecom-session.controller';
import { StaffQywxOAuthController } from './rest/staff-qywx-oauth.controller';
import { StaffSettlementController } from './rest/staff-settlement.controller';
import { WecomModule } from '../wecom/module';
import { StaffAgentService } from './services/staff-agent.service';
import { StaffAgentAuditService } from './services/staff-agent-audit.service';
import { StaffAiTextService } from './services/staff-ai-text.service';
import { StaffAsrService } from './services/staff-asr.service';
import { StaffMonoClientService } from './services/staff-mono-client.service';
import { StaffQywxOAuthService } from './services/staff-qywx-oauth.service';
import { StaffSessionService } from './services/staff-session.service';
import { StaffStoreVisitService } from './services/staff-store-visit.service';
import { StaffGuideOverviewService } from './services/staff-guide-overview.service';
import { StaffStoreHealthService } from './services/staff-store-health.service';
import { StaffSettlementService } from './services/staff-settlement.service';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { StaffTaskRulesService } from './services/staff-task-rules.service';
import { StaffTaskScopeService } from './services/staff-task-scope.service';
import { StaffCustomerScopeService } from './services/staff-customer-scope.service';
import { StaffCustomersService } from './services/staff-customers.service';
import { StaffTasksService } from './services/staff-tasks.service';
import { StaffPointsService } from './services/staff-points.service';
import { StaffPerformanceDraftService } from './services/staff-performance-draft.service';
import { StaffInfoService } from './services/staff-info.service';
import { StaffInfoSummaryService } from './services/staff-info-summary.service';
import { StaffContentService } from './services/staff-content.service';
import { StaffTodayService } from './services/staff-today.service';
import { ItemcodeEventInboxService } from './services/itemcode-event-inbox.service';
import { buildStaffMonoTools } from './tools/staff-mono.tools';
import { buildStaffTaskTools } from './tools/staff-task.tools';
import { buildStaffCustomerTools } from './tools/staff-customer.tools';
import { buildStaffPerformanceTools } from './tools/staff-performance.tools';
import { buildStaffStoreHealthTools } from './tools/staff-store-health.tools';
import { STAFF_TOOL_REGISTRY } from './staff.tokens';

/**
 * 员工端接入（staffapp / STAFFAPP 渠道，拆分方案 §3/§4.5/§5.3；B-P1 D1 扩充）：
 * - 员工票换会话：POST /api/staff/auth/exchange
 * - 对话：POST /api/staff/chat/stream（SSE 主路径）+ POST /api/staff/chat（同步兜底）
 * - 到店券核销：GET /api/staff/orders/by-code/:token + POST /api/staff/orders/:id/fulfill（C2）
 * - 今天/任务/统计：GET /api/staff/today、/tasks*、/stats（D1）
 * - 资讯：GET /api/staff/info*、POST /info/:id/read、/info/read-all（M5-N1）；评论/点赞/AI 总结（M5-N2）
 * - 营销内容：GET /api/staff/content*、POST /content/:id/publish（M5-M1）、
 *   POST /content/:id/remix 一键成稿（M5-M2：staff_content_remix 场景 + 违禁词 + 缓存幂等）
 * - 顾客面：GET /api/staff/customers*、拨号/记忆端点（M3-C；绑定 ∪ 企微归属范围服务）
 * - 口述业绩草稿：POST /api/staff/performance/draft（M4-C，只出草稿不落库，页面麦克风与
 *   draft_performance 对话工具同源 StaffPerformanceDraftService；审计落 staff_agent_runs）
 * - 一物一码入站：POST /api/open/itemcode/events（D1，验签照 claim-revoked 先例）
 * - 工具：staff 独立注册表（STAFF_TOOL_REGISTRY）只注册员工只读查询与 save_memory（待确认），
 *   与 agent-runtime 的 admin 注册表物理隔离；出站签名查一物一码 /open/mall/query/*。
 * AgentResolverService/LlmClientService/RedisService 上游不导出，
 * 按 wechat-kf/sidebar/moment 先例自行 re-provide；LlmTraceModule 是全局模块直接注入。
 * ConversationModule 提供 KfComplianceService（留言/成稿/话术违禁词复用同词表，content 模块先例）；
 * ContactMemoryModule 提供 ContactMemoryService（顾客记忆读写）；ServiceDeskModule 提供
 * UserServiceProfileService（话术记忆段注入，sidebar prepare 同款）。
 */
@Module({
  imports: [
    ConversationModule,
    ContactMemoryModule,
    ServiceDeskModule,
    PointsModule, // D5-B 员工钱包兑换：StaffPointsService 注入 GiftService（PointsModule 无环、export GiftService）
    SettlementModule, // StaffStoreVisitService 到店券核销同事务落分账流水
    WecomModule, // 员工端企微登录 code→userid（WecomApiService.jscode2session）
  ],
  controllers: [
    StaffAuthController,
    StaffAsrController,
    StaffChatController,
    StaffOrdersController,
    StaffHealthController,
    StaffGuideOverviewController,
    StaffTasksController,
    StaffCustomersController,
    StaffInfoController,
    StaffContentController,
    StaffPointsController,
    StaffPerformanceController,
    ItemcodeEventsController,
    StaffWecomSessionController,
    StaffQywxOAuthController,
    StaffSettlementController,
  ],
  providers: [
    StaffSessionService,
    StaffMonoClientService,
    StaffQywxOAuthService,
    StaffStoreVisitService,
    StaffGuideOverviewService,
    StaffStoreHealthService,
    StaffSettlementService,
    FileStorageService,
    StaffJwtGuard,
    {
      provide: STAFF_TOOL_REGISTRY,
      useFactory: (
        monoClient: StaffMonoClientService,
        tasks: StaffTasksService,
        customers: StaffCustomersService,
        performanceDrafts: StaffPerformanceDraftService,
        storeHealth: StaffStoreHealthService,
      ) => {
        const registry = new ToolRegistryService();
        registry.register([
          ...buildStaffMonoTools(monoClient),
          ...buildStaffTaskTools(tasks),
          ...buildStaffCustomerTools(customers),
          ...buildStaffPerformanceTools(performanceDrafts),
          ...buildStaffStoreHealthTools(storeHealth),
        ]);
        return registry;
      },
      inject: [
        StaffMonoClientService,
        StaffTasksService,
        StaffCustomersService,
        StaffPerformanceDraftService,
        StaffStoreHealthService,
      ],
    },
    StaffAgentService,
    StaffAsrService,
    // D1：审计 / 规则 / 收件箱 / 任务面
    StaffAgentAuditService,
    StaffAiTextService,
    StaffTaskScopeService,
    StaffCustomerScopeService,
    StaffTaskRulesService,
    ItemcodeEventInboxService,
    StaffTasksService,
    StaffPointsService,
    StaffPerformanceDraftService,
    StaffCustomersService,
    StaffInfoService,
    StaffInfoSummaryService,
    StaffContentService,
    StaffTodayService,
    // re-provide（上游不导出，wechat-kf/sidebar 先例）
    AgentResolverService,
    AsrConfigService,
    LlmClientService,
    RedisService,
  ],
  exports: [
    StaffSessionService,
    // H1+H2 门店健康度：REST /api/staff/health 消费 + agent-trigger runner 快照任务委托
    StaffStoreHealthService,
    // M4-B 员工日报扇出消费（agent-trigger 模块委托生成，不走会话链路）
    StaffTasksService,
    StaffAiTextService,
  ],
})
export class StaffModule {}
