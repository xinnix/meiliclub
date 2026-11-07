import { Module } from '@nestjs/common';
import { PointsModule } from '../points/module';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { MarketingStrategyService } from './services/marketing-strategy.service';
import { MarketingDecisionService } from './services/marketing-decision.service';
import { MarketingEngineService } from './services/marketing-engine.service';
import { MarketingRunService } from './services/marketing-run.service';

/**
 * 营销策略引擎域（F13）：策略配置 + 事件监听引擎 + RULE/AI 决策 + 运行审计。
 * 依赖图红线：本模块禁止 import 任何消息发送通道（WecomModule/WechatKfModule 均不可达）
 * ——GRANT_POINTS 全自动（站内入账）、SUGGEST_COUPON 只产建议行，发券动作物理上
 * 位于 sidebar REST（销售人工确认），用架构而非约定守住「不自动发券」。
 * 服务带 @Cron（建议过期清扫），必须单一 Module 声明（agent-trigger.module 同注释）。
 */
@Module({
  imports: [PointsModule], // exports PointsService（GRANT_POINTS 事务内入账）
  providers: [
    MarketingStrategyService,
    MarketingDecisionService,
    MarketingEngineService,
    MarketingRunService, // @Cron 建议过期清扫
    AgentResolverService, // 局部声明（AI 决策通道），先例 agent-trigger.module
    LlmClientService,
  ],
  exports: [MarketingStrategyService, MarketingRunService],
})
export class MarketingModule {}
