import { Module } from '@nestjs/common';
import { TaskModule } from '../task/module';
import { CustomerProfileModule } from '../customer-profile/customer-profile.module';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { AgentTriggerDispatcherService } from './services/agent-trigger-dispatcher.service';
import { AgentTriggerRunnerService } from './services/agent-trigger-runner.service';
import { AgentRunSweeperService } from './services/agent-run-sweeper.service';

/**
 * Agent 触发器域（vision §10）：定时编排 dispatcher + 动作执行器 + AgentRun 审计。
 * 依赖图红线（PRD P1）：本模块禁止 import 任何消息发送通道（WecomModule/WechatKfModule/
 * KfReplyActionsService 均不可达）——动作白名单枚举 + 模块依赖图双重隔离，静默/定时/批量
 * 自动发送在结构上不可表达。
 * 服务带 @Cron，必须单一 Module 声明（多模块重复 providers 会多实例多次触发，
 * 见 customer-profile.module 注释）。
 */
@Module({
  imports: [TaskModule, CustomerProfileModule], // 各自 exports CopilotTaskService / CustomerProfileService
  providers: [
    AgentTriggerDispatcherService,
    AgentTriggerRunnerService,
    AgentRunSweeperService, // RUNNING 孤儿行清扫（@Cron，随本模块单点声明防重复注册）
    AgentResolverService, // 局部声明（SUMMARY_REPORT 叙事用），先例 customer-profile.module
    LlmClientService,
  ],
  exports: [],
})
export class AgentTriggerModule {}
