import { describe, expect, it, vi } from 'vitest';
import { NotFoundBusinessException } from '../../../core/exceptions';
import { getStaffAgentRunDetail, listStaffAgentRuns } from './staff-agent-run.router';

describe('staff-agent-run.router 只读查询（盲区 3A）', () => {
  it('listStaffAgentRuns 支持状态/场景/时间/关键词筛选并返回动作数且剥离手机号', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'sar_1',
        staffAccountId: 'sa_1',
        staffExtId: 1001,
        sceneKey: 'staff_chat',
        status: 'SUCCESS',
        toolNames: ['query_store_health', 'list_tasks'],
        inputTokens: 820,
        outputTokens: 310,
        latencyMs: 1850,
        resultSummary: '已返回本店近 7 日核销概况与 3 条待回访任务',
        error: null,
        refType: null,
        refId: null,
        createdAt: new Date('2026-12-22T10:00:00.000Z'),
        staffAccount: {
          id: 'sa_1',
          name: '王店长',
          scope: 'STORE',
          dealerName: '滨江旗舰店',
          brandName: '罗丽芬',
          staffExtId: 1001,
        },
        _count: { actions: 2 },
      },
    ]);
    const prisma: any = {
      staffAgentRun: {
        findMany,
        count: vi.fn().mockResolvedValue(1),
      },
    };

    const res = await listStaffAgentRuns(prisma, {
      status: 'SUCCESS',
      sceneKey: 'staff_chat',
      keyword: '王店长',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    const selectArg = findMany.mock.calls[0][0].select;
    expect(selectArg.staffAccount.select.phone).toBeUndefined();

    expect(res.items[0]).toMatchObject({
      id: 'sar_1',
      sceneKey: 'staff_chat',
      actionCount: 2,
      toolNames: ['query_store_health', 'list_tasks'],
      latencyMs: 1850,
    });
  });

  it('getStaffAgentRunDetail 返回完整 actions 执行步骤，不存在时抛出 NotFound', async () => {
    const prismaMissing: any = {
      staffAgentRun: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    await expect(getStaffAgentRunDetail(prismaMissing, 'nope')).rejects.toThrow(
      NotFoundBusinessException,
    );

    const prismaOk: any = {
      staffAgentRun: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'sar_1',
          staffAccountId: 'sa_1',
          staffExtId: 1001,
          sceneKey: 'staff_chat',
          status: 'SUCCESS',
          toolNames: ['create_tasks'],
          inputTokens: 500,
          outputTokens: 200,
          latencyMs: 1200,
          resultSummary: '已准备建单待确认',
          error: null,
          refType: null,
          refId: null,
          createdAt: new Date('2026-12-22T10:00:00.000Z'),
          staffAccount: {
            id: 'sa_1',
            name: '王店长',
            scope: 'STORE',
            dealerName: '滨江旗舰店',
            brandName: '罗丽芬',
            staffExtId: 1001,
          },
          actions: [
            {
              id: 'saa_1',
              runId: 'sar_1',
              toolName: 'create_tasks',
              args: { title: '回访林小美' },
              status: 'CONFIRMED',
              result: '已创建 1 条任务',
              error: null,
              confirmedAt: new Date('2026-12-22T10:01:00.000Z'),
              createdAt: new Date('2026-12-22T10:00:30.000Z'),
            },
          ],
        }),
      },
    };

    const detail = await getStaffAgentRunDetail(prismaOk, 'sar_1');
    expect(detail.actionCount).toBe(1);
    expect(detail.actions[0].toolName).toBe('create_tasks');
    expect(detail.actions[0].status).toBe('CONFIRMED');
  });
});
