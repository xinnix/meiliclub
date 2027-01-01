import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MasterDataGuardService } from '../../masterdata/master-data-guard.service';
import { setMasterDataGuardService, setEmployeeService } from '../../../trpc/trpc';
import { employeeRouter } from './employee.router';

function setModes(values: Record<string, string>) {
  const settings: any = { get: (key: string) => values[key] };
  setMasterDataGuardService(new MasterDataGuardService(settings));
}

const EXISTING_EMPLOYEE = {
  id: 'e1',
  name: '张三',
  phone: '13800000001',
  wecomUserid: 'zhangsan',
  personExtId: 101,
  title: '顾问',
  wecomDeptId: 3,
  isActive: true,
};

function createCaller(employeeOverrides: Record<string, any> = {}) {
  const employee = {
    findUnique: vi.fn(async () => ({ ...EXISTING_EMPLOYEE })),
    findMany: vi.fn(async () => []),
    count: vi.fn(async () => 0),
    create: vi.fn(async (args: any) => ({ id: 'created', ...args.data })),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    delete: vi.fn(async (args: any) => ({ id: args.where.id })),
    deleteMany: vi.fn(async () => ({ count: 1 })),
    ...employeeOverrides,
  };
  const prisma: any = { employee };
  const user = {
    id: 'admin1',
    permissions: ['employee:read', 'employee:create', 'employee:update', 'employee:delete'],
    roles: [],
  };
  const caller = employeeRouter.createCaller({ prisma, user } as any);
  return { caller, prisma, employee };
}

const fakeEmployeeService = {
  syncFromWecom: vi.fn(async () => ({ created: 0, updated: 0, deptCount: 0 })),
  syncPhonesFromWecom: vi.fn(async () => ({
    total: 0,
    updated: 0,
    unchanged: 0,
    missingPhone: 0,
    failed: [],
  })),
};

const expectReadonly = (promise: Promise<unknown>, details: Record<string, unknown>) =>
  expect(promise).rejects.toMatchObject({
    code: 'CONFLICT',
    message: expect.stringContaining('该数据由上游 Mono 主数据同步维护，后台只读'),
    cause: {
      errorCode: 'MASTER_DATA_READONLY',
      details: expect.objectContaining(details),
    },
  });

beforeEach(() => {
  setModes({ MASTER_DATA_SOURCE: 'LOCAL' });
  fakeEmployeeService.syncFromWecom.mockClear();
  fakeEmployeeService.syncPhonesFromWecom.mockClear();
  setEmployeeService(fakeEmployeeService as any);
});

describe('employee 主数据写保护（ORG_PERSON）', () => {
  it('LOCAL：create/update/delete/deleteMany 与同步全部放行（行为不变）', async () => {
    const { caller, employee } = createCaller();
    await caller.create({ data: { name: '李四', wecomUserid: 'lisi' } });
    await caller.update({ id: 'e1', data: { name: '改名' } });
    await caller.delete({ id: 'e1' });
    await caller.deleteMany({ ids: ['e1'] });
    await caller.syncFromWecom({});
    await caller.syncPhonesFromWecom({});

    expect(employee.create).toHaveBeenCalledTimes(1);
    expect(employee.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ name: '改名' }) }),
    );
    expect(employee.delete).toHaveBeenCalledTimes(1);
    expect(employee.deleteMany).toHaveBeenCalledTimes(1);
    expect(fakeEmployeeService.syncFromWecom).toHaveBeenCalledTimes(1);
    expect(fakeEmployeeService.syncPhonesFromWecom).toHaveBeenCalledTimes(1);
  });

  it('MONO：create 拒绝、delete 拒绝、deleteMany 整体拒绝并列出 ids', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, employee } = createCaller();

    await expectReadonly(caller.create({ data: { name: '李四', wecomUserid: 'lisi' } }), {
      domain: 'ORG_PERSON',
      action: 'create',
    });
    await expectReadonly(caller.delete({ id: 'e1' }), {
      domain: 'ORG_PERSON',
      action: 'delete',
    });
    await expectReadonly(caller.deleteMany({ ids: ['e1', 'e2'] }), {
      domain: 'ORG_PERSON',
      action: 'deleteMany',
      conflictIds: ['e1', 'e2'],
    });
    expect(employee.create).not.toHaveBeenCalled();
    expect(employee.delete).not.toHaveBeenCalled();
    expect(employee.deleteMany).not.toHaveBeenCalled();
  });

  it('MONO：update 修改 mono 管辖字段（name/wecomUserid/isActive 等）拒绝', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, employee } = createCaller();

    await expectReadonly(caller.update({ id: 'e1', data: { name: '改名' } }), {
      domain: 'ORG_PERSON',
      action: 'update',
    });
    await expectReadonly(caller.update({ id: 'e1', data: { wecomUserid: 'newuserid' } }), {
      domain: 'ORG_PERSON',
    });
    await expectReadonly(caller.update({ id: 'e1', data: { isActive: false } }), {
      domain: 'ORG_PERSON',
    });
    await expectReadonly(caller.update({ id: 'e1', data: { title: '新职务' } }), {
      domain: 'ORG_PERSON',
    });
    expect(employee.update).not.toHaveBeenCalled();
  });

  it('MONO：update 提交未变化的 mono 字段 + 本地白名单字段放行，且仅写白名单字段', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, employee } = createCaller();

    await caller.update({
      id: 'e1',
      data: {
        name: '张三', // 未变化
        title: '顾问', // 未变化
        wecomUserid: 'zhangsan', // 未变化
        bio: '新简介',
        avatar: 'images/avatar.png',
        skills: '售后',
        sort: 5,
        maxActiveCustomers: 100,
        acceptingNew: false,
      },
    });

    expect(employee.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'e1' },
        data: expect.objectContaining({
          bio: '新简介',
          avatar: 'images/avatar.png',
          skills: '售后',
          sort: 5,
          maxActiveCustomers: 100,
          acceptingNew: false,
          updatedById: 'admin1',
        }),
      }),
    );
    const written = employee.update.mock.calls[0][0].data;
    expect(written).not.toHaveProperty('name');
    expect(written).not.toHaveProperty('title');
    expect(written).not.toHaveProperty('wecomUserid');
    // 未变化的 wecomUserid 不触发投递缓存清理
    expect(written).not.toHaveProperty('qrUrl');
  });

  it('MONO：update 仅本地白名单字段放行（不提交 mono 字段）', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, employee } = createCaller();
    await caller.update({ id: 'e1', data: { bio: '只改简介', sort: 2 } });
    expect(employee.update).toHaveBeenCalledTimes(1);
  });

  it('MONO：syncFromWecom / syncPhonesFromWecom 拒绝并提示由 Mono 同步', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller } = createCaller();
    await expectReadonly(caller.syncFromWecom({}), {
      domain: 'ORG_PERSON',
      action: 'syncFromWecom',
    });
    await expectReadonly(caller.syncPhonesFromWecom({}), {
      domain: 'ORG_PERSON',
      action: 'syncPhonesFromWecom',
    });
    expect(fakeEmployeeService.syncFromWecom).not.toHaveBeenCalled();
    expect(fakeEmployeeService.syncPhonesFromWecom).not.toHaveBeenCalled();
  });

  it('分域覆盖：总模式 MONO 但 ORG_PERSON 显式 LOCAL 时 employee 写操作放行', async () => {
    setModes({
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_ORG_PERSON: 'LOCAL',
    });
    const { caller, employee } = createCaller();
    await caller.create({ data: { name: '李四', wecomUserid: 'lisi' } });
    await caller.update({ id: 'e1', data: { name: '改名' } });
    expect(employee.create).toHaveBeenCalledTimes(1);
    expect(employee.update).toHaveBeenCalledTimes(1);
  });
});
