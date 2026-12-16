import { Module, Provider, forwardRef } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { ProductModule } from '../product/module';
import { KnowledgeModule } from '../knowledge/module';
import { KnowledgeService } from '../knowledge/services/knowledge.service';
import { StyleTrainingModule } from '../style-training/style-training.module';
import { StyleExampleService } from '../style-training/services/style-example.service';
import { TaskModule } from '../task/module';
import { PointsModule } from '../points/module';
import { CustomerProfileModule } from '../customer-profile/customer-profile.module';
import { ContactMemoryModule } from '../contact-memory/contact-memory.module';
import { ServiceDeskModule } from '../service-desk/module';
import { ConversationModule } from '../conversation/conversation.module';
import { CONVERSATION_ENGINE } from '../conversation/conversation.tokens';
import { createKfConversationEngine } from './services/kf-conversation.factory';
import { PointsService } from '../points/services/points.service';
import { OrderService } from '../product/services/order.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../shared/services/redis.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../shared/services/industry-context.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { ToolRegistryService } from '../agent-runtime/services/tool-registry.service';
import { WechatKfCryptoService } from './services/kf-crypto.service';
import { WechatKfApiService } from './services/kf-api.service';
import { WechatKfService } from './services/kf.service';
import { SalesLlmService } from './services/sales-llm.service';
import { KfIntentService } from './services/kf-intent.service';
import { KfEscalationRouterService } from './services/kf-escalation-router.service';
import { KfAgentService } from './services/kf-agent.service';
import { KfReplyActionsService } from './services/kf-reply-actions.service';
import { KfQueryFixService } from './services/kf-query-fix.service';
import { KfComplianceService } from './services/kf-compliance.service';
import { createKfCustomerTools } from './services/kf-customer.tools';
import { createKfOrderTools } from './services/kf-order.tools';
import { KF_TOOL_REGISTRY } from './kf-tokens';
import { KfController } from './rest/kf.controller';
import { CustomerServiceController } from './rest/customer-service.controller';
import { AsrConfigService } from '../../shared/services/asr-config.service';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { KfMediaAssetService } from './services/kf-media-asset.service';
import { KfMediaUnderstandService } from './services/kf-media-understand.service';
import { VisionModule } from '../vision/module';

/**
 * 会话引擎（S2 通道内核）KF 侧装配：与 WechatKfService spec 直构的默认路径
 * 共用 createKfConversationEngine 工厂，两条构造路径逐字段同构（防漂移）。
 */
const CONVERSATION_ENGINE_PROVIDER: Provider = {
  provide: CONVERSATION_ENGINE,
  inject: [
    KfAgentService,
    SalesLlmService,
    KnowledgeService,
    KfComplianceService,
    StyleExampleService,
  ],
  useFactory: (agent, kernel, knowledge, compliance, style) =>
    createKfConversationEngine({ agent, kernel, knowledge, style, compliance }),
};

/** 启动时向 KF 注册表登记顾客自助查询工具 + 打包建单工具（发卡已上移适配器，工具无 I/O 依赖） */
const KF_TOOLS_SETUP: Provider = {
  provide: 'KF_TOOLS_SETUP',
  inject: [KF_TOOL_REGISTRY, PrismaService, PointsService, OrderService],
  useFactory: (
    registry: ToolRegistryService,
    prisma: PrismaService,
    points: PointsService,
    orderService: OrderService,
  ) => {
    registry.register(createKfCustomerTools(prisma, points));
    registry.register(createKfOrderTools(prisma, orderService));
    return true;
  },
};

@Module({
  imports: [
    forwardRef(() => WecomModule),
    ProductModule,
    KnowledgeModule,
    StyleTrainingModule,
    TaskModule,
    PointsModule,
    CustomerProfileModule,
    ContactMemoryModule,
    ServiceDeskModule,
    ConversationModule,
    VisionModule,
  ],
  controllers: [KfController, CustomerServiceController],
  providers: [
    WechatKfCryptoService,
    WechatKfApiService,
    WechatKfService,
    SalesLlmService,
    KfIntentService,
    KfEscalationRouterService,
    KfAgentService,
    KfReplyActionsService,
    KfQueryFixService,
    // KfComplianceService 由 ConversationModule 提供并 export（S2 平移，避免双实例）
    CONVERSATION_ENGINE_PROVIDER,
    AgentResolverService,
    AsrConfigService,
    // FileStorageService 上游不导出，按 skin/campaign 先例自行 re-provide（KfMediaAssetService 依赖）
    FileStorageService,
    KfMediaAssetService,
    KfMediaUnderstandService,

    IndustryContextService,
    LlmClientService,
    RedisService,
    { provide: KF_TOOL_REGISTRY, useClass: ToolRegistryService },
    KF_TOOLS_SETUP,
  ],
  exports: [WechatKfApiService, WechatKfCryptoService, WechatKfService],
})
export class WechatKfModule {}
