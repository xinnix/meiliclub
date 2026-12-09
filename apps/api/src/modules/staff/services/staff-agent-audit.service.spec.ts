import { describe, expect, it, vi } from 'vitest';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import type { StaffIdentity } from '../staff.tokens';

const STAFF: StaffIdentity = {
  accountId: 'acct_1',
  staffExtId: 12,
  scope: 'STORE',
  dealerId: 88,
  name: '张小丽',
  identities: [],
};

describe('StaffAgentAuditService（每次运行落一条）', () => {
  it('落 staff_agent_runs 一条 + 嵌套 actions（工具调用 EXECUTED）', async () => {
    const create = vi.fn(async () => ({ id: 'run_1' }));
    const prisma: any = { staffAgentRun: { create } };
    const svc = new StaffAgentAuditService(prisma);

    const id = await svc.recordRun({
      staff: STAFF,
      sceneKey: 'staff_chat',
      status: 'SUCCESS',
      latencyMs: 1234,
      toolNames: ['query_transfers'],
      inputTokens: 100,
      outputTokens: 30,
      resultSummary: '近 3 张在途单',
      refType: 'staffAccount',
      refId: 'acct_1',
      actions: [{ toolName: 'query_transfers', status: 'EXECUTED', result: '{"total":3}' }],
    });

    expect(id).toBe('run_1');
    expect(create).toHaveBeenCalledTimes(1);
    const data = (create.mock.calls[0] as any[])[0].data as any;
    expect(data).toMatchObject({
      staffAccountId: 'acct_1',
      staffExtId: 12,
      sceneKey: 'staff_chat',
      status: 'SUCCESS',
      latencyMs: 1234,
      inputTokens: 100,
      outputTokens: 30,
    });
    expect(data.actions.create).toHaveLength(1);
    expect(data.actions.create[0]).toMatchObject({
      toolName: 'query_transfers',
      status: 'EXECUTED',
    });
  });

  it('DEGRADED/ERROR 也各落一条（模型故障/异常不丢审计）', async () => {
    const create = vi.fn(async () => ({ id: 'run_x' }));
    const svc = new StaffAgentAuditService({ staffAgentRun: { create } } as any);
    await svc.recordRun({
      staff: STAFF,
      sceneKey: 'staff_today',
      status: 'DEGRADED',
      latencyMs: 5,
    });
    await svc.recordRun({
      staff: STAFF,
      sceneKey: 'staff_chat',
      status: 'ERROR',
      latencyMs: 5,
      error: 'boom',
    });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('审计落库失败不影响业务（返回 null，不抛）', async () => {
    const prisma: any = {
      staffAgentRun: {
        create: vi.fn(async () => {
          throw new Error('db down');
        }),
      },
    };
    const svc = new StaffAgentAuditService(prisma);
    await expect(
      svc.recordRun({ staff: STAFF, sceneKey: 'staff_chat', status: 'SUCCESS', latencyMs: 1 }),
    ).resolves.toBeNull();
  });

  it('spec 直构缺省 prisma → 静默跳过，返回 null', async () => {
    const svc = new StaffAgentAuditService(undefined);
    await expect(
      svc.recordRun({ staff: STAFF, sceneKey: 'staff_chat', status: 'SUCCESS', latencyMs: 1 }),
    ).resolves.toBeNull();
  });
});
