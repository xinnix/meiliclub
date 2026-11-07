import { Module } from '@nestjs/common';
import { ServiceDeskModule } from '../service-desk/module';
import { RedisService } from '../../shared/services/redis.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../shared/services/industry-context.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { ProductModule } from '../product/module';
import { KnowledgeModule } from '../knowledge/module';
import { WecomModule } from '../wecom/module';
import { TaskModule } from '../task/module';
import { CustomerProfileModule } from '../customer-profile/customer-profile.module';
import { ContactMemoryModule } from '../contact-memory/contact-memory.module';
import { MarketingModule } from '../marketing/module';
import { SidebarClientController } from './rest/sidebar-client.controller';
import { SidebarOauthController } from './rest/sidebar-oauth.controller';
import { CopilotGenerateService } from './services/copilot-generate.service';
import { CopilotLlmService } from './services/copilot-llm.service';
import { SendEventService } from './services/send-event.service';
import { SidebarAuthService } from './services/sidebar-auth.service';
import { SidebarProductsService } from './services/sidebar-products.service';
import { SidebarCouponService } from './services/sidebar-coupon.service';
import { SidebarProfileService } from './services/sidebar-profile.service';
import { SidebarTagsService } from './services/sidebar-tags.service';
import { SidebarTaskService } from './services/sidebar-task.service';
import { SidebarMaterialService } from './services/sidebar-material.service';
import { SidebarRecommendService } from './services/sidebar-recommend.service';

/**
 * 侧边栏域（Member 第三身份，纯 REST，独立于 Admin/User）
 * - OAuth2（企微 employees）→ 白名单 → Member JWT
 * - 客户画像聚合（Contact + User 订单历史 + 语义标签）+ JS-SDK 签名
 * - AI Copilot 生成（意图识别 + 3 策略流式）+ 发送事件上报
 * - 待跟进任务面（F7）：话术生成 + 完成/忽略（任务领域逻辑在 TaskModule）
 * 依赖 WecomModule（企微 API）、ProductModule（产品目录供 prompt）、
 * KnowledgeModule（RAG 检索）、TaskModule（任务领域层）
 */
@Module({
  imports: [
    ServiceDeskModule,
    WecomModule,
    ProductModule,
    KnowledgeModule,
    TaskModule,
    CustomerProfileModule,
    ContactMemoryModule,
    MarketingModule, // exports MarketingRunService（建议 merge 进推荐 Tab + 采纳/忽略回写）
  ],
  controllers: [SidebarOauthController, SidebarClientController],
  providers: [
    SidebarAuthService,
    SidebarProfileService,
    SidebarTagsService,
    CopilotLlmService,
    CopilotGenerateService,
    SendEventService,
    SidebarProductsService,
    SidebarCouponService,
    SidebarTaskService,
    SidebarMaterialService,
    SidebarRecommendService,
    AgentResolverService,

    IndustryContextService,
    LlmClientService,
    RedisService,
  ],
  exports: [SidebarProfileService],
})
export class SidebarModule {}
