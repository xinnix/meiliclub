import { describe, expect, it, vi } from 'vitest';
import { WecomOrgSyncSchedule } from './wecom-org-sync.schedule';

function setup(settings: Record<string, string | undefined>) {
  const employeeService = {
    syncFromWecom: vi.fn(async () => ({ created: 0, updated: 0, deptCount: 0 })),
  };
  const settingsService = { get: vi.fn((key: string) => settings[key]) };
  const schedule = new WecomOrgSyncSchedule(employeeService as any, settingsService as any);
  return { schedule, employeeService, settingsService };
}

describe('WecomOrgSyncSchedule（P1 默认关闭，应急兼容）', () => {
  it('WECOM_ORG_SYNC_ENABLED 未配置（默认 false）→ 跳过定时同步', async () => {
    const { schedule, employeeService } = setup({
      WX_WORK_CORP_ID: 'corp',
      WX_WORK_SECRET: 'secret',
      WX_WORK_STAFF_DEPARTMENT_ID: '1',
    });
    await schedule.dailySync();
    expect(employeeService.syncFromWecom).not.toHaveBeenCalled();
  });

  it('WECOM_ORG_SYNC_ENABLED=false → 跳过定时同步', async () => {
    const { schedule, employeeService } = setup({
      WECOM_ORG_SYNC_ENABLED: 'false',
      WX_WORK_CORP_ID: 'corp',
      WX_WORK_SECRET: 'secret',
      WX_WORK_STAFF_DEPARTMENT_ID: '1',
    });
    await schedule.dailySync();
    expect(employeeService.syncFromWecom).not.toHaveBeenCalled();
  });

  it('WECOM_ORG_SYNC_ENABLED=true 且凭据齐全 → 执行企微组织同步', async () => {
    const { schedule, employeeService } = setup({
      WECOM_ORG_SYNC_ENABLED: 'true',
      WX_WORK_CORP_ID: 'corp',
      WX_WORK_SECRET: 'secret',
      WX_WORK_STAFF_DEPARTMENT_ID: '1',
    });
    await schedule.dailySync();
    expect(employeeService.syncFromWecom).toHaveBeenCalledTimes(1);
  });

  it('开启但凭据缺失 → 仍静默跳过', async () => {
    const { schedule, employeeService } = setup({ WECOM_ORG_SYNC_ENABLED: 'true' });
    await schedule.dailySync();
    expect(employeeService.syncFromWecom).not.toHaveBeenCalled();
  });
});
