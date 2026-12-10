import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AgentTriggerAction } from '@meiliclub/shared';
import {
  GenerateTaskParamsSchema,
  ProfileRefreshParamsSchema,
  StoreHealthSnapshotParamsSchema,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { CopilotTaskService } from '../../task/services/copilot-task.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';
import { StaffDailyReportService } from './staff-daily-report.service';
import { StaffStoreHealthService } from '../../staff/services/staff-store-health.service';
import { computeOverview, startOfToday } from '../../agent-runtime/services/overview-agg';

/** 执行器消费的触发器形状（params 已由 router/共享 schema 判别校验） */
export interface RunnerTrigger {
  id: string;
  name: string;
  action: AgentTriggerAction;
}

/**
 * Agent 触发器动作执行器（纯执行，不含抢占/审计壳——那在 dispatcher）。
 * 依赖图红线（PRD P1）：本类只产出任务/内部数据，禁止 import 任何消息发送通道
 * （Wecom/WechatKf/KfReplyActions 均不可达）；动作白名单 = AgentTriggerAction 枚举封闭集。
 */
@Injectable()
export class AgentTriggerRunnerService {
  private readonly logger = new Logger(AgentTriggerRunnerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly copilotTaskService: CopilotTaskService,
    private readonly customerProfileService: CustomerProfileService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly staffDailyReport: StaffDailyReportService,
    private readonly storeHealth: StaffStoreHealthService,
  ) {}

  async execute(trigger: RunnerTrigger, runId: string, rawParams: unknown): Promise<unknown> {
    switch (trigger.action) {
      case 'GENERATE_TASK':
        return this.generateTask(GenerateTaskParamsSchema.parse(rawParams ?? {}), runId);
      case 'PROFILE_REFRESH':
        return this.profileRefresh(ProfileRefreshParamsSchema.parse(rawParams ?? {}));
      case 'SUMMARY_REPORT':
        return this.summaryReport(runId);
      case 'STAFF_DAILY_REPORT':
        // 扇出按 staff_accounts 逐人生成子 run（本 runId 为父审计壳；推送走逐人事件由 wecom 侧订阅）
        return this.staffDailyReport.generateForRun(trigger.id);
      case 'STORE_HEALTH_SNAPSHOT':
        // 全量 ACTIVE 门店逐店算昨日快照（幂等落表；mono 域缺数不 block；输出摘要进 AgentRun.output）
        return this.storeHealth.snapshotForDate(
          StoreHealthSnapshotParamsSchema.parse(rawParams ?? {}).date,
        );
      default:
        throw new Error(`未知动作: ${trigger.action as string}`);
    }
  }

  /** 批量生成 FOLLOW_UP：有主 + externalUserId + 近 N 天无互动；PENDING 排除防堆积；幂等靠 sourceType+sourceId+taskType 唯一 */
  private async generateTask(
    params: { taskType: 'FOLLOW_UP'; title: string; maxCount: number; idleDays: number },
    runId: string,
  ) {
    const now = new Date();
    const cutoff = new Date(now.getTime() - params.idleDays * 86_400_000);
    const candidates = await this.prisma.contact.findMany({
      where: {
        ownerEmployeeId: { not: null },
        externalUserId: { not: null },
        status: { not: 'ARCHIVED' },
        lastActiveAt: { lt: cutoff },
      },
      orderBy: { lastActiveAt: 'desc' },
      take: params.maxCount * 3,
      select: { id: true },
    });
    // 防堆积：已有 PENDING FOLLOW_UP 的客户本轮跳过（等销售处理完，下轮再建）
    const busy = new Set(
      (
        await this.prisma.copilotTask.findMany({
          where: { surface: 'WECOM_SIDEBAR', taskType: 'FOLLOW_UP', status: 'PENDING' },
          select: { contactId: true },
        })
      ).map((r) => r.contactId),
    );
    const todo = candidates.filter((c) => !busy.has(c.id)).slice(0, params.maxCount);
    let created = 0;
    for (const c of todo) {
      await this.copilotTaskService
        .createTask({
          contactId: c.id,
          taskType: 'FOLLOW_UP',
          sourceType: 'AGENT_TRIGGER',
          sourceId: `${runId}:${c.id}`, // 幂等键：runId 维度唯一，重放不重条
          title: params.title,
          triggerAt: now,
        })
        .then(() => created++)
        .catch((err: Error) =>
          this.logger.warn(`GENERATE_TASK 建任务失败 ${c.id}: ${err?.message}`),
        );
    }
    return { scanned: candidates.length, created, skippedExisting: candidates.length - created };
  }

  /** 委托 customer-profile 批量刷新（stale 过滤 + tryClaim 节流 + 锁三重兜底，与 04:30 Cron 不双跑） */
  private async profileRefresh(params: { maxCount: number }) {
    return this.customerProfileService.refreshStaleBatch(params.maxCount);
  }

  /** 经营日报：computeOverview 销售口径单源（只读）+ boss_insight 场景 LLM 叙事（失败不判 FAILED） */
  private async summaryReport(runId: string) {
    const until = startOfToday(new Date());
    const since = new Date(until.getTime() - 24 * 3600_000);
    const metrics = await computeOverview(this.prisma, since, until);

    let narrative: string | null = null;
    try {
      const llm = await this.agentResolver.resolve('boss_insight');
      if (llm.enabled && this.llmClient.isConfigured({ apiUrl: llm.apiUrl, apiKey: llm.apiKey })) {
        narrative = await this.llmClient.chat({
          systemPrompt:
            '你是经营分析师，基于给定 JSON 指标输出 200 字以内的中文经营摘要，只输出摘要正文，不要解释。',
          userContent: JSON.stringify(metrics),
          model: llm.model,
          temperature: llm.temperature ?? 0.3,
          maxTokens: 800,
          timeoutMs: 30_000,
          apiUrl: llm.apiUrl,
          apiKey: llm.apiKey,
          thinkingParam: llm.thinkingParam,
          trace: {
            sceneKey: 'boss_insight',
            llmConfigId: llm.llmConfigId,
            refType: 'agentRun',
            refId: runId,
          },
        });
        narrative = narrative?.trim() || null;
      }
    } catch (err: any) {
      // metrics 已是有效产出，叙事失败不判 FAILED（output.narrative=null）
      this.logger.warn(`SUMMARY_REPORT 叙事生成失败: ${err?.message}`);
      narrative = null;
    }
    return {
      window: { since: since.toISOString(), until: until.toISOString() },
      metrics: metrics as unknown as Record<string, unknown>,
      narrative,
    };
  }
}
