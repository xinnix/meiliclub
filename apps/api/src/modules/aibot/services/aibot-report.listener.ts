import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  AGENT_RUN_SUCCEEDED,
  type AgentRunSucceededPayload,
} from '../../agent-trigger/services/agent-run-events';
import { AibotDailyReportService } from './aibot-daily-report.service';

/** SUMMARY_REPORT 的产出形状（runner 约定：metrics + narrative，narrative 可为 null） */
interface SummaryReportOutput {
  window?: { since?: string; until?: string };
  metrics?: unknown;
  narrative?: string | null;
}

/**
 * 经营日报推送监听器：订阅 AGENT_RUN_SUCCEEDED，命中 SUMMARY_REPORT 时把日报推到企微。
 *
 * 为什么不写在 dispatcher 里：AgentTriggerModule 禁止 import 消息通道（PRD P1 红线）。
 * 本类位于 aibot 模块（属于「消息通道」一侧），订阅单向广播 —— 依赖方向：
 * aibot → agent-run-events（纯常量/类型），agent-trigger 不知道 aibot 存在。
 */
@Injectable()
export class AibotReportListener {
  private readonly logger = new Logger(AibotReportListener.name);

  constructor(private readonly dailyReport: AibotDailyReportService) {}

  @OnEvent(AGENT_RUN_SUCCEEDED, { async: true })
  async handle(payload: AgentRunSucceededPayload): Promise<void> {
    if (payload?.action !== 'SUMMARY_REPORT') return;
    const output = (payload.output ?? {}) as SummaryReportOutput;
    try {
      await this.dailyReport.pushDailyReport(output.narrative ?? null);
    } catch (err) {
      // best-effort：推送失败不影响 AgentRun 审计结论
      this.logger.warn(`日报推送失败 runId=${payload.runId}: ${(err as Error).message}`);
    }
  }
}
