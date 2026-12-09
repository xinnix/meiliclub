import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WecomStaffReportPushListener } from './wecom-staff-report-push.listener';
import type { StaffDailyReportReadyPayload } from '../../agent-trigger/services/agent-run-events';

/**
 * M4-B 员工日报推送桩（验收 C.4）：
 * - 映射齐 + 凭据齐 → message/send 调用形状对（touser=企微 userid、text 单聊、agentid）；
 * - 映射缺失 → output.push=SKIPPED_NO_WECOM_MAPPING，不调 sendMessage；
 * - 凭据缺失 → output.push=SKIPPED_WECOM_NOT_CONFIGURED，不查映射；
 * - 幂等：output.push 已存在不重发；发送失败收敛为 FAILED 不 throw。
 */

function makePayload(
  overrides: Partial<StaffDailyReportReadyPayload> = {},
): StaffDailyReportReadyPayload {
  return {
    runId: 'run_child_1',
    staffAccountId: 'acct_store',
    date: '2026-12-09',
    narrative: '今日完成 3 件、待办 5 件（逾期 2、紧急 1）。',
    ...overrides,
  };
}

function makeSpec(
  opts: {
    settings?: Record<string, string>;
    accountPhone?: string | null;
    employeeWecomUserid?: string | null;
    output?: Record<string, unknown> | null;
    sendThrows?: Error;
  } = {},
) {
  const prisma: any = {
    agentRun: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'run_child_1',
        output: opts.output === undefined ? { date: '2026-12-09', narrative: 'x' } : opts.output,
      }),
      update: vi.fn().mockResolvedValue({}),
    },
    staffAccount: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'acct_store',
        phone: 'accountPhone' in opts ? opts.accountPhone : '13800001111',
      }),
    },
    employee: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          opts.employeeWecomUserid === null
            ? null
            : { wecomUserid: opts.employeeWecomUserid ?? 'emp_001' },
        ),
    },
  };
  const settings: any = {
    get: vi.fn(
      (k: string) =>
        opts.settings?.[k] ??
        { WX_WORK_CORP_ID: 'corp1', WX_WORK_SECRET: 'sec1', WX_WORK_AGENT_ID: '100' }[k],
    ),
  };
  const wecomApi: any = {
    getAccessToken: vi.fn().mockResolvedValue('token_1'),
    sendMessage: opts.sendThrows
      ? vi.fn().mockRejectedValue(opts.sendThrows)
      : vi.fn().mockResolvedValue({ errcode: 0 }),
  };
  const listener = new WecomStaffReportPushListener(prisma, settings, wecomApi);
  (listener as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { listener, prisma, settings, wecomApi };
}

describe('WecomStaffReportPushListener', () => {
  it('映射齐 + 凭据齐 → message/send 形状对（touser=企微 userid、text 单聊、agentid）+ push=SENT', async () => {
    const { listener, prisma, wecomApi } = makeSpec();
    await listener.handle(makePayload());

    expect(wecomApi.getAccessToken).toHaveBeenCalledWith('corp1', 'sec1');
    expect(wecomApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(wecomApi.sendMessage).toHaveBeenCalledWith('token_1', {
      touser: 'emp_001',
      msgtype: 'text',
      agentid: 100,
      text: { content: '今日完成 3 件、待办 5 件（逾期 2、紧急 1）。' },
    });
    expect(prisma.agentRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run_child_1' },
        data: {
          output: expect.objectContaining({
            push: expect.objectContaining({ status: 'SENT' }),
          }),
        },
      }),
    );
  });

  it('映射缺失（账号无手机号）→ SKIPPED_NO_WECOM_MAPPING，不调 sendMessage，不 throw', async () => {
    const { listener, prisma, wecomApi } = makeSpec({ accountPhone: null });
    await expect(listener.handle(makePayload())).resolves.toBeUndefined();

    expect(wecomApi.sendMessage).not.toHaveBeenCalled();
    expect(prisma.agentRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          output: expect.objectContaining({
            push: expect.objectContaining({ status: 'SKIPPED_NO_WECOM_MAPPING' }),
          }),
        },
      }),
    );
  });

  it('映射缺失（phone 配不到 employees）→ SKIPPED_NO_WECOM_MAPPING', async () => {
    const { listener, wecomApi, prisma } = makeSpec({ employeeWecomUserid: null });
    await listener.handle(makePayload());

    expect(wecomApi.sendMessage).not.toHaveBeenCalled();
    const data = prisma.agentRun.update.mock.calls[0][0].data;
    expect(data.output.push.status).toBe('SKIPPED_NO_WECOM_MAPPING');
    expect(data.output.push.detail).toContain('无配对成员');
  });

  it('凭据缺失 → SKIPPED_WECOM_NOT_CONFIGURED，不查映射不发消息（桩态：owner 补凭据即通）', async () => {
    const { listener, wecomApi, prisma } = makeSpec({
      settings: { WX_WORK_CORP_ID: '', WX_WORK_SECRET: '', WX_WORK_AGENT_ID: '' },
    });
    await listener.handle(makePayload());

    expect(prisma.staffAccount.findUnique).not.toHaveBeenCalled();
    expect(wecomApi.sendMessage).not.toHaveBeenCalled();
    const data = prisma.agentRun.update.mock.calls[0][0].data;
    expect(data.output.push.status).toBe('SKIPPED_WECOM_NOT_CONFIGURED');
  });

  it('幂等：output.push 已存在（事件重投）→ 不重发不回写', async () => {
    const { listener, wecomApi, prisma } = makeSpec({
      output: { date: '2026-12-09', push: { status: 'SENT' } },
    });
    await listener.handle(makePayload());

    expect(wecomApi.sendMessage).not.toHaveBeenCalled();
    expect(prisma.agentRun.update).not.toHaveBeenCalled();
  });

  it('发送失败（企微 API 报错）→ push=FAILED 带 detail，listener 不 throw', async () => {
    const { listener, prisma } = makeSpec({
      sendThrows: new Error('企业微信 API 错误: invalid agentid (errcode: 81013)'),
    });
    await expect(listener.handle(makePayload())).resolves.toBeUndefined();

    const data = prisma.agentRun.update.mock.calls[0][0].data;
    expect(data.output.push.status).toBe('FAILED');
    expect(data.output.push.detail).toContain('81013');
  });

  it('审计不含手机号明文：回写 output.push 无 phone 字段', async () => {
    const { listener, prisma } = makeSpec();
    await listener.handle(makePayload());

    const outputStr = JSON.stringify(prisma.agentRun.update.mock.calls[0][0].data.output);
    expect(outputStr).not.toContain('13800001111');
  });
});
