import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';

/** RUNNING 超过该时长即判定为进程崩溃遗留的孤儿行（现有动作均为有界批处理 + LLM 秒级超时，1 小时远超合法执行时长） */
const ORPHAN_AFTER_MS = 60 * 60 * 1000;

/** 单轮清扫上限（与 OrderExpiryService 同型的有界批处理） */
const SWEEP_BATCH = 50;

/** error 字段标记（执行审计页一眼可辨来源；timeout-sweeper 前缀供检索） */
const ERROR_MARKER =
  'timeout-sweeper: RUNNING 超 1 小时未结束，判定为进程崩溃遗留的孤儿行，已自动置 FAILED';

/**
 * AgentRun RUNNING 孤儿行清扫（dispatcher 头注释自认的「崩溃留 RUNNING 孤儿行仅人工排查」的自动化）：
 * API 进程在 run 执行中途崩溃/被杀时，AgentRun 永久滞留 RUNNING，审计页只能人工甄别。
 * 每 10 分钟扫一轮：RUNNING 且 startedAt 超 1 小时 → FAILED + error 标记 + finishedAt/durationMs 补齐。
 *
 * - 不做 AGENT_TRIGGER_ENABLED 门控：清扫是审计数据修正而非触发动作，功能关闭后存量
 *   RUNNING 孤儿行仍需收敛（关闭后 dispatcher 不再产生新孤儿行）。
 * - 不重放：孤儿 run 的产出本就丢失（nextRunAt 已推进），置 FAILED 仅收敛审计状态。
 * - 竞态安全：updateMany 复查 status=RUNNING，扫描与正常终态回写并发时 count=0 跳过；
 *   即使极端情况下误标了仍在执行的 run，executeAndFinalize 的无条件回写会以真实终态覆盖自愈。
 * - 带 @Cron 的服务必须单一 Module 声明（见 agent-trigger.module 注释）。
 */
@Injectable()
export class AgentRunSweeperService {
  private readonly logger = new Logger(AgentRunSweeperService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweepOrphanRuns(): Promise<void> {
    const cutoff = new Date(Date.now() - ORPHAN_AFTER_MS);
    const orphans = await this.prisma.agentRun
      .findMany({
        where: { status: 'RUNNING', startedAt: { lt: cutoff } }, // 命中 @@index([status, startedAt])
        select: { id: true, action: true, startedAt: true },
        take: SWEEP_BATCH,
      })
      .catch((err: Error) => {
        this.logger.warn(`孤儿行扫描失败（跳过本轮）: ${err?.message}`);
        return [];
      });
    if (orphans.length === 0) return;

    let swept = 0;
    for (const run of orphans) {
      try {
        const res = await this.prisma.agentRun.updateMany({
          where: { id: run.id, status: 'RUNNING' }, // 复查守卫：防扫描后已正常结束的竞态误标
          data: {
            status: 'FAILED',
            finishedAt: new Date(),
            durationMs: Date.now() - run.startedAt.getTime(),
            error: ERROR_MARKER,
          },
        });
        if (res.count > 0) swept += 1;
      } catch (err: any) {
        this.logger.warn(`孤儿行 ${run.id} 置 FAILED 失败: ${err?.message}`);
      }
    }
    if (swept > 0) {
      this.logger.warn(`AgentRun 孤儿行清扫: ${swept} 条 RUNNING 超 1 小时的执行已置 FAILED`);
    }
  }
}
