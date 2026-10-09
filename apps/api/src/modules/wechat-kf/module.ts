import { Module } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { ProductModule } from '../product/module';
import { KnowledgeModule } from '../knowledge/module';
import { TaskModule } from '../task/module';
import { RedisService } from '../../shared/services/redis.service';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { WechatKfCryptoService } from './services/kf-crypto.service';
import { WechatKfApiService } from './services/kf-api.service';
import { WechatKfService } from './services/kf.service';
import { SalesLlmService } from './services/sales-llm.service';
import { KfIntentService } from './services/kf-intent.service';
import { KfEscalationRouterService } from './services/kf-escalation-router.service';
import { KfController } from './rest/kf.controller';
import { CustomerServiceController } from './rest/customer-service.controller';

@Module({
  imports: [WecomModule, ProductModule, KnowledgeModule, TaskModule],
  controllers: [KfController, CustomerServiceController],
  providers: [
    WechatKfCryptoService,
    WechatKfApiService,
    WechatKfService,
    SalesLlmService,
    KfIntentService,
    KfEscalationRouterService,
    AgentResolverService,
    LlmClientService,
    RedisService,
  ],
  exports: [WechatKfApiService, WechatKfCryptoService, WechatKfService],
})
export class WechatKfModule {}
