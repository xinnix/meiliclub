import { describe, expect, it, vi } from 'vitest';
import { EmployeeService } from './employee.service';

/** 企微手机号同步：成功/无变化/缺失/单成员失败都要进报表（不静默堆积） */
function createCtx(employees: any[]) {
  const update = vi.fn(async () => ({}));
  const prisma: any = { employee: { findMany: vi.fn(async () => employees), update } };
  const settings: any = {
    get: vi.fn((key: string) => (key === 'WX_WORK_CORP_ID' ? 'corp_demo' : 'secret_demo')),
  };
  const wecomApi: any = {
    getAccessToken: vi.fn(async () => 'token_demo'),
    getMember: vi.fn(async (_token: string, userid: string) => {
      const map: Record<string, any> = {
        w1: { mobile: '13800000001' },
        w2: { mobile: '13800000002' },
        w3: { mobile: '' },
      };
      return map[userid] ?? {};
    }),
  };
  const service = new EmployeeService(prisma, settings, {} as any, wecomApi);
  return { service, update, wecomApi };
}

describe('EmployeeService.syncPhonesFromWecom', () => {
  it('更新/无变化/缺失分别计数，缺失不阻断其他成员', async () => {
    const { service, update } = createCtx([
      { id: 'e1', wecomUserid: 'w1', phone: null },
      { id: 'e2', wecomUserid: 'w2', phone: '13800000002' },
      { id: 'e3', wecomUserid: 'w3', phone: null },
    ]);

    const result = await service.syncPhonesFromWecom();

    expect(result).toMatchObject({
      total: 3,
      updated: 1,
      unchanged: 1,
      missingPhone: 1,
      failed: [],
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'e1' },
      data: { phone: '13800000001' },
    });
  });

  it('单个成员拉取失败：记入 failed 报表，后续成员继续同步', async () => {
    const { service, update, wecomApi } = createCtx([
      { id: 'e1', wecomUserid: 'w1', phone: null },
      { id: 'e2', wecomUserid: 'w2', phone: null },
    ]);
    wecomApi.getMember.mockImplementation(async (_token: string, userid: string) => {
      if (userid === 'w1') throw new Error('errcode 60011 无权限');
      return { mobile: '13800000002' };
    });

    const result = await service.syncPhonesFromWecom();

    expect(result.failed).toEqual([
      { employeeId: 'e1', wecomUserid: 'w1', reason: 'errcode 60011 无权限' },
    ]);
    expect(result.updated).toBe(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'e2' },
      data: { phone: '13800000002' },
    });
  });

  it('未配置企微凭据：抛出可见错误（降级为手工指认，不静默）', async () => {
    const { service } = createCtx([]);
    const ctxService = service as any;
    ctxService.settings.get.mockReturnValue('');

    await expect(ctxService.syncPhonesFromWecom()).rejects.toMatchObject({
      errorCode: 'EMPLOYEE_SYNC_WECOM_UNCONFIGURED',
    });
  });
});

describe('EmployeeService.syncFromWecom', () => {
  it('未配置品牌总部部门 ID：报错文案为品牌总部口径且不调用企微接口', async () => {
    const settings: any = {
      get: vi.fn((key: string) => (key === 'WX_WORK_STAFF_DEPARTMENT_ID' ? '' : 'demo')),
    };
    const wecomApi: any = {
      getAccessToken: vi.fn(),
      listDepartments: vi.fn(),
    };
    const service = new EmployeeService({} as any, settings, {} as any, wecomApi);

    await expect(service.syncFromWecom()).rejects.toMatchObject({
      errorCode: 'EMPLOYEE_SYNC_DEPARTMENT_MISSING',
      message: expect.stringContaining('品牌总部部门 ID'),
    });
    expect(wecomApi.getAccessToken).not.toHaveBeenCalled();
  });
});
