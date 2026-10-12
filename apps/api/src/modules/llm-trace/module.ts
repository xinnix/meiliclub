import { Global, Module } from '@nestjs/common';
import { LlmTraceService } from './llm-trace.service';

/**
 * 全局模块：LLM 调用流水写入（聚合读走 trpc/llm-usage.router + llm-usage-agg 纯函数，docs/dev/llm-observability-plan）。
 * @Global 使各模块 re-provide 的 LlmClientService 多实例都注入同一 trace 单例；
 * LlmTraceService 带 retention @Cron，必须单一 Module 声明（铁律）。
 */
@Global()
@Module({
  providers: [LlmTraceService],
  exports: [LlmTraceService],
})
export class LlmTraceModule {}
