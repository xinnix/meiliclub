import { Module } from '@nestjs/common';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { ContactMemoryModule } from '../contact-memory/contact-memory.module';
import { TagDefModule } from '../tag-def/tag-def.module';
import { CustomerProfileService } from './services/customer-profile.service';

/**
 * 客户画像域（记忆库雏形，vision §8：标签不是记忆）
 * 画像段落随客户行为自动更新（KF 消息/订单支付/粘贴对话 + 每日 Cron 兜底）。
 * 不依赖任何业务模块（Prisma/Settings 均全局）——被 ProductModule（订单钩子）、
 * WechatKfModule（消息钩子 + prompt 注入）与 SidebarModule（粘贴钩子 + 摘要卡）共用，
 * 避免循环依赖；服务带 @Cron，必须单次声明（多模块重复 providers 会多实例多次触发）。
 */
@Module({
  imports: [ContactMemoryModule, TagDefModule],
  providers: [CustomerProfileService, AgentResolverService, LlmClientService],
  exports: [CustomerProfileService],
})
export class CustomerProfileModule {}
