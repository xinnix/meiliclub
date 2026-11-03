import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentRunSweeperService } from './agent-run-sweeper.service';

/**
 * AgentRun RUNNING 孤儿行清扫：
 * - 只扫 RUNNING 且 startedAt 超 1 小时的行（命中 @@index([status, startedAt])）
 * - 置 FAILED + timeout-sweeper error 标记 + finishedAt/durationMs 补齐
 * - updateMany 复查 status=RUNNING（count=0 竞态跳过，不误计/不误报）
 * - 无孤儿行 / 查询失败 → 静默或跳过本轮
 */
function makeSweeper(overrides: Record<string, any> = {}) {
  const prisma: any = {
    agentRun: {
      findMany: vi.fn().mockResolvedValue(overrides.orphans ?? []),
      updateMany: vi.fn().mockResolvedValue({ count: overrides.sweepCount ?? 1 }),
    },
  };
  const sweeper = new AgentRunSweeperService(prisma);
  (sweeper as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { sweeper, prisma };
}

describe('AgentRunSweeperService.sweepOrphanRuns', () => {
  let nowSpy: any;

  beforeEach(() => {
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(new Date('2026-11-02T12:00:00Z').getTime());
  });

  it('扫描条件：RUNNING 且 startedAt 超过 1 小时', async () => {
    const { sweeper, prisma } = makeSweeper();
    await sweeper.sweepOrphanRuns();
    expect(prisma.agentRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'RUNNING', startedAt: { lt: new Date('2026-11-02T11:00:00Z') } },
        take: 50,
      }),
    );
    expect(prisma.agentRun.updateMany).not.toHaveBeenCalled();
  });

  it('孤儿行置 FAILED + timeout-sweeper 标记，并补齐 finishedAt/durationMs', async () => {
    const { sweeper, prisma } = makeSweeper({
      orphans: [
        { id: 'run_1', action: 'SUMMARY_REPORT', startedAt: new Date('2026-11-02T10:30:00Z') },
      ],
    });
    await sweeper.sweepOrphanRuns();
    expect(prisma.agentRun.updateMany).toHaveBeenCalledWith({
      where: { id: 'run_1', status: 'RUNNING' },
      data: expect.objectContaining({
        status: 'FAILED',
        error: expect.stringContaining('timeout-sweeper'),
        durationMs: 90 * 60_000, // mocked now 12:00 − startedAt 10:30
        finishedAt: expect.any(Date),
      }),
    });
  });

  it('复查守卫 count=0（扫描后已正常结束）→ 不计入清扫数', async () => {
    const { sweeper, prisma } = makeSweeper({
      orphans: [
        { id: 'run_1', action: 'GENERATE_TASK', startedAt: new Date('2026-11-02T10:00:00Z') },
      ],
      sweepCount: 0,
    });
    await sweeper.sweepOrphanRuns();
    expect(prisma.agentRun.updateMany).toHaveBeenCalled();
    expect((sweeper as any).logger.warn).not.toHaveBeenCalled();
  });

  it('单行置 FAILED 失败不中断其余行', async () => {
    const { sweeper, prisma } = makeSweeper({
      orphans: [
        { id: 'run_1', action: 'GENERATE_TASK', startedAt: new Date('2026-11-02T10:00:00Z') },
        { id: 'run_2', action: 'PROFILE_REFRESH', startedAt: new Date('2026-11-02T10:00:00Z') },
      ],
    });
    prisma.agentRun.updateMany
      .mockRejectedValueOnce(new Error('db 写失败'))
      .mockResolvedValueOnce({ count: 1 });
    await sweeper.sweepOrphanRuns();
    expect(prisma.agentRun.updateMany).toHaveBeenCalledTimes(2);
    expect((sweeper as any).logger.warn).toHaveBeenCalledWith(expect.stringContaining('run_1'));
  });

  it('扫描查询失败 → 跳过本轮不 throw', async () => {
    const { sweeper, prisma } = makeSweeper();
    prisma.agentRun.findMany.mockRejectedValue(new Error('db 挂了'));
    await expect(sweeper.sweepOrphanRuns()).resolves.toBeUndefined();
    expect(prisma.agentRun.updateMany).not.toHaveBeenCalled();
  });

  it('无孤儿行 → 零写入零告警', async () => {
    const { sweeper, prisma } = makeSweeper({ orphans: [] });
    await sweeper.sweepOrphanRuns();
    expect(prisma.agentRun.updateMany).not.toHaveBeenCalled();
    expect((sweeper as any).logger.warn).not.toHaveBeenCalled();
  });
});
