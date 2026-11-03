import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import type { AgentTriggerAction, AgentTriggerSchedule } from '@wesale/shared';
import type { Event } from '@wesale/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { AgentTriggerRunnerService } from './agent-trigger-runner.service';
import { computeNextRunAt } from './compute-next-run';
import { EVENT_RECEIVED } from '../../event/services/event.service';
import { AGENT_RUN_SUCCEEDED, type AgentRunSucceededPayload } from './agent-run-events';

/** dispatcher 消费的触发器最小形状（runTrigger 内复查完整行） */
interface DueTrigger {
  id: string;
  nextRunAt: Date;
  schedule: AgentTriggerSchedule;
}

/**
 * Agent 触发器 dispatcher（vision §10）：@Cron 整点扫表 → CAS 原子抢占 → AgentRun 审计壳。
 * 门控 AGENT_TRIGGER_ENABLED!=='true' 时零动作（灰度，与 KF_PIPELINE_ENABLED 同模式）。
 * 崩溃中途留 RUNNING 孤儿行：本时段产出丢失但不重放（nextRunAt 已推进），由
 * AgentRunSweeperService 定时清扫置 FAILED（error 带 timeout-sweeper 标记），无需人工排查。
 */
@Injectable()
export class AgentTriggerDispatcherService {
  private readonly logger = new Logger(AgentTriggerDispatcherService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly runner: AgentTriggerRunnerService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * 定时扫表：**每 5 分钟**（原为每小时整点）。
   *
   * 为什么加密到 5 分钟：
   * 1. 原 `0 * * * *` 只有每小时 1 次机会——API 若在 08:55 重启未及时就绪、
   *    或 09:00~10:00 之间宕机，当次 Cron 直接丢失，日报要等一整天。
   * 2. 边界抖动：`nextRunAt lte now` 在整点前后毫秒级差异下可能错过，
   *    下一小时才补。
   *
   * 安全性：多扫不会重复执行——runTrigger 的 CAS
   * （`updateMany where nextRunAt=<读值>`）保证只有一个执行者能推进水位，
   * 其余 count===0 静默跳过（与 AgentPipeline.version 乐观锁同型）。
   * 触发时刻本身仍由 computeNextRunAt 精确控制（如 09:00），
   * 扫表频率只影响「最多迟到多久」——从 ≤60 分钟降到 ≤5 分钟。
   */
  @Cron('*/5 * * * *')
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

  /**
   * 事件驱动触发（schedule=ON_EVENT，vision §4.3 → §10）：统一事件流到达即评估。
   * 与定时扫表共用 executeAndFinalize 执行链与 AgentRun 审计壳（含 eventId 来源溯源）。
   * (triggerId,eventId) 唯一索引兼作去重：同事件对同触发器只跑一次，P2002 静默跳过。
   * 门控与 dispatch 相同：AGENT_TRIGGER_ENABLED!=='true' 时零动作；动作白名单不变，P1 红线不破。
   */
  @OnEvent(EVENT_RECEIVED, { async: true })
  async dispatchEventDriven(event: Event): Promise<void> {
    try {
      if (this.settings.get('AGENT_TRIGGER_ENABLED') !== 'true') return;
      const triggers = await this.prisma.agentTrigger.findMany({
        where: { enabled: true, schedule: 'ON_EVENT', eventType: event.type },
        take: 20,
      });
      for (const trigger of triggers) {
        try {
          const run = await this.prisma.agentRun.create({
            data: {
              triggerId: trigger.id,
              action: trigger.action,
              status: 'RUNNING',
              eventId: event.id,
            },
          });
          await this.prisma.agentTrigger.update({
            where: { id: trigger.id },
            data: { lastRunAt: new Date() },
          });
          await this.executeAndFinalize(trigger, run.id);
        } catch (err: any) {
          // 同 trigger+event 已跑过（唯一索引）→ 静默跳过；其余记日志不中断后续触发器
          if (err?.code !== 'P2002') {
            this.logger.warn(`事件触发失败 ${trigger.id} @ ${event.type}: ${err?.message}`);
          }
        }
      }
    } catch (err: any) {
      this.logger.warn(`事件驱动触发评估失败 @ ${event?.type}: ${err?.message}`);
    }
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
      // 广播「run 成功 + 产出」（不带任何发送凭证）：经营日报等下游消费者自行决定是否推送。
      // 本类不 import 任何发送通道，依赖图红线（PRD P1）不破。
      this.eventEmitter.emit(AGENT_RUN_SUCCEEDED, {
        runId,
        triggerId: trigger.id ?? null,
        triggerName: trigger.name,
        action: trigger.action,
        output,
      } satisfies AgentRunSucceededPayload);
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
