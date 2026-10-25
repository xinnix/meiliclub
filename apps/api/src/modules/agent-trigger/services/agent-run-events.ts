/**
 * Agent 执行完成的进程内广播频道。
 *
 * 为什么需要它：AgentTriggerModule 有硬性依赖图红线（禁止 import 消息发送通道，
 * 见 agent-trigger/module.ts 注释 / PRD P1 结构性保障）。但经营日报算完必须发出去。
 * 解法：dispatcher 只广播「某次 run 成功 + output」，不 import 任何发送方；
 * aibot 模块订阅该频道自行推送。红线不破，依赖方向单向（aibot → 常量，而非反向）。
 */
export const AGENT_RUN_SUCCEEDED = 'agent.run.succeeded';

/** 广播载荷（只带审计所需最小信息，不含任何发送凭证） */
export interface AgentRunSucceededPayload {
  runId: string;
  triggerId: string | null;
  triggerName: string;
  action: string;
  output: unknown;
}
