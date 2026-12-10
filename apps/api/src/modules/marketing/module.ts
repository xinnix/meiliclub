import { Module } from '@nestjs/common';
import { PointsModule } from '../points/module';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { WecomApiService } from '../wecom/services/wecom-api.service';
import { WechatService } from '../wechat/wechat.service';
import { RedisService } from '../../shared/services/redis.service';
import { MarketingStrategyService } from './services/marketing-strategy.service';
import { MarketingDecisionService } from './services/marketing-decision.service';
import { MarketingEngineService } from './services/marketing-engine.service';
import { MarketingGrantNotifyService } from './services/marketing-grant-notify.service';
import { MarketingRunService } from './services/marketing-run.service';

/**
 * 营销策略引擎域（F13）：策略配置 + 事件监听引擎 + RULE/AI 决策 + 运行审计。
 * 依赖图约定（2026-12-10 item 35 修订）：不 import WecomModule/WechatKfModule（消息通道
 * 模块不可达，防循环依赖）；GRANT_COUPON 的 KF 窗口卡片经局部声明 WecomApiService 达成
 * （先例 AgentResolverService/LlmClientService 局部声明），二期订阅消息兜底同样局部声明
 * WechatService。
 * 动作分级：GRANT_POINTS 站内入账 + 同事务建到账通知单（PointsNotice，二期）；
 * GRANT_COUPON 不领不入账 + 窗口内 best-effort 卡片 + 订阅消息兜底（失败降级留
 * PENDING）；SUGGEST_COUPON 只产建议行，发券动作物理上位于 sidebar REST（销售人工
 * 确认），用架构而非约定守住「建议≠发放」。
 * 服务带 @Cron（建议过期清扫），必须单一 Module 声明（agent-trigger.module 同注释）。
 * 本模块导出 MarketingGrantNotifyService（coupon 模块 ADMIN_BATCH 批量发券复用通知链路）。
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
    MarketingGrantNotifyService, // 局部声明（GRANT_COUPON KF 窗口卡片 + 订阅消息兜底）
    WecomApiService, // ↑ 的消息出口依赖（RedisService/WechatService 同按先例 re-provide）
    WechatService,
    RedisService,
  ],
  exports: [MarketingStrategyService, MarketingRunService, MarketingGrantNotifyService],
})
export class MarketingModule {}
