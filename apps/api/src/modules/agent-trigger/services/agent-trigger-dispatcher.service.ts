import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { AgentTriggerAction, AgentTriggerSchedule } from '@wesale/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { AgentTriggerRunnerService } from './agent-trigger-runner.service';
import { computeNextRunAt } from './compute-next-run';

/** dispatcher 消费的触发器最小形状（runTrigger 内复查完整行） */
interface DueTrigger {
  id: string;
  nextRunAt: Date;
  schedule: AgentTriggerSchedule;
}

/**
 * Agent 触发器 dispatcher（vision §10）：@Cron 整点扫表 → CAS 原子抢占 → AgentRun 审计壳。
 * 门控 AGENT_TRIGGER_ENABLED!=='true' 时零动作（灰度，与 KF_PIPELINE_ENABLED 同模式）。
 * 崩溃中途留 RUNNING 孤儿行：本时段产出丢失但不重放（nextRunAt 已推进），审计页可见人工排查。
 */
@Injectable()
export class AgentTriggerDispatcherService {
  private readonly logger = new Logger(AgentTriggerDispatcherService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly runner: AgentTriggerRunnerService,
  ) {}

  @Cron('0 * * * *')
  async dispatch(): Promise<void> {
    if (this.settings.get('AGENT_TRIGGER_ENABLED') !== 'true') return;
    const now = new Date();
    const due = await this.prisma.agentTrigger.findMany({
      where: { enabled: true, nextRunAt: { lte: now } },
      take: 50,
    });
    for (const t of due) {
      await this.runTrigger(t as DueTrigger, now).catch((err: Error) =>
        this.logger.warn(`触发器执行失败 ${t.id}: ${err?.message}`),
      );
    }
  }

  /** 手动触发入口（runOnce）：建审计行后后台执行，不占用调度水位（不推进 nextRunAt） */
  async executeForRun(triggerId: string, runId: string): Promise<void> {
    const trigger = await this.prisma.agentTrigger.findUnique({ where: { id: triggerId } });
    if (!trigger) return;
    await this.executeAndFinalize(trigger, runId);
  }

  /** CAS 原子抢占（next_run_at 水位 compare-and-swap）→ 审计行 → 执行 */
  private async runTrigger(t: DueTrigger, now: Date): Promise<void> {
    // count===0 = 已被抢占（并发 dispatcher / 重复实例兜底），静默跳过——与 AgentPipeline.version 乐观锁同型
    const claimed = await this.prisma.agentTrigger.updateMany({
      where: { id: t.id, nextRunAt: t.nextRunAt },
      data: { lastRunAt: now, nextRunAt: computeNextRunAt(t.schedule, now) },
    });
    if (claimed.count === 0) return;

    const trigger = await this.prisma.agentTrigger.findUnique({ where: { id: t.id } });
    if (!trigger) return;
    const run = await this.prisma.agentRun.create({
      data: { triggerId: trigger.id, action: trigger.action, status: 'RUNNING' },
    });
    await this.executeAndFinalize(trigger, run.id);
  }

  /** 执行 + 终态回写（SUCCEEDED+output / FAILED+error 截断 4KB）；手动与调度共用 */
  private async executeAndFinalize(
    trigger: { id: string; name: string; action: AgentTriggerAction; params: unknown },
    runId: string,
  ): Promise<void> {
    const started = Date.now();
    try {
      const output = await this.runner.execute(trigger, runId, trigger.params as never);
      await this.prisma.agentRun.update({
        where: { id: runId },
        data: {
          status: 'SUCCEEDED',
          finishedAt: new Date(),
          durationMs: Date.now() - started,
          output: output as never,
        },
      });
      this.logger.log(`触发器执行成功: ${trigger.name} (${trigger.action})`);
    } catch (err: any) {
      await this.prisma.agentRun
        .update({
          where: { id: runId },
          data: {
            status: 'FAILED',
            finishedAt: new Date(),
            durationMs: Date.now() - started,
            error: String(err?.message ?? err).slice(0, 4000),
          },
        })
        .catch(() => undefined);
      this.logger.warn(`触发器执行失败: ${trigger.name}: ${err?.message}`);
    }
  }
}
