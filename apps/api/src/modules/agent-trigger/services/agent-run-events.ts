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

/**
 * M4-B 员工日报逐人推送频道：STAFF_DAILY_REPORT runner 每生成一人发一条，
 * 消息通道侧（wecom 模块 listener）订阅后做手机号映射 + message/send。
 * 依赖方向同 AGENT_RUN_SUCCEEDED（wecom → 常量，agent-trigger 不知道 wecom 存在）；
 * 不复用 AGENT_RUN_SUCCEEDED：aibot 经营日报线按 action 过滤那条频道，互不误碰。
 * 载荷不含手机号（映射在服务端 listener 内做，红线）。
 */
export const STAFF_DAILY_REPORT_READY = 'agent.staff_daily_report.ready';

export interface StaffDailyReportReadyPayload {
  /** 子 AgentRun id（推送结果写回其 output.push） */
  runId: string;
  staffAccountId: string;
  date: string;
  /** 日报正文（模型生成或模板兜底，推送即发此段） */
  narrative: string;
}
