import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MasterDataGuardService } from '../../masterdata/master-data-guard.service';
import {
  setChannelPairingService,
  setEmployeeService,
  setMasterDataGuardService,
} from '../../../trpc/trpc';
import { channelRouter } from './channel.router';

function setModes(values: Record<string, string>) {
  const settings: any = { get: (key: string) => values[key] };
  setMasterDataGuardService(new MasterDataGuardService(settings));
}

const fakePairingService = {
  setEmployeePhone: vi.fn(async (employeeId: string, phone: string | null) => ({
    id: employeeId,
    name: '张三',
    wecomUserid: 'zhangsan',
    phone,
  })),
  assign: vi.fn(async () => ({ paired: 1 })),
  autoPair: vi.fn(async () => ({ paired: 0 })),
};

const fakeEmployeeService = {
  syncPhonesFromWecom: vi.fn(async () => ({
    total: 0,
    updated: 0,
    unchanged: 0,
    missingPhone: 0,
    failed: [],
  })),
};

function createCaller() {
  return channelRouter.createCaller({
    prisma: {} as any,
    user: { id: 'admin1', permissions: ['channel:read', 'channel:update'], roles: [] },
  } as any);
}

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
  fakePairingService.setEmployeePhone.mockClear();
  fakePairingService.assign.mockClear();
  fakePairingService.autoPair.mockClear();
  fakeEmployeeService.syncPhonesFromWecom.mockClear();
  setChannelPairingService(fakePairingService as any);
  setEmployeeService(fakeEmployeeService as any);
});

describe('channel 主数据写保护（updateEmployeePhone / syncEmployeePhones）', () => {
  it('LOCAL：手工维护手机号、同步手机号、配对指认与自动配对全部放行', async () => {
    const caller = createCaller();
    await caller.updateEmployeePhone({ employeeId: 'e1', phone: '13800000001' });
    await caller.syncEmployeePhones({});
    await caller.assignPairing({ staffId: 'st1', employeeId: 'e1' });
    await caller.autoPair({});

    expect(fakePairingService.setEmployeePhone).toHaveBeenCalledWith('e1', '13800000001');
    expect(fakeEmployeeService.syncPhonesFromWecom).toHaveBeenCalledTimes(1);
    expect(fakePairingService.assign).toHaveBeenCalledTimes(1);
    expect(fakePairingService.autoPair).toHaveBeenCalledTimes(1);
  });

  it('MONO（ORG_PERSON）：updateEmployeePhone 拒绝', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const caller = createCaller();
    await expectReadonly(caller.updateEmployeePhone({ employeeId: 'e1', phone: '13800000001' }), {
      domain: 'ORG_PERSON',
      action: 'updateEmployeePhone',
    });
    expect(fakePairingService.setEmployeePhone).not.toHaveBeenCalled();
  });

  it('MONO（仅 STORE_DEALER 覆盖）：updateEmployeePhone 也拒绝', async () => {
    setModes({
      MASTER_DATA_SOURCE: 'LOCAL',
      MASTER_DATA_MODE_STORE_DEALER: 'MONO',
    });
    const caller = createCaller();
    await expectReadonly(caller.updateEmployeePhone({ employeeId: 'e1', phone: '13800000001' }), {
      domain: 'STORE_DEALER',
      action: 'updateEmployeePhone',
    });
    expect(fakePairingService.setEmployeePhone).not.toHaveBeenCalled();
  });

  it('MONO：syncEmployeePhones 拒绝', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const caller = createCaller();
    await expectReadonly(caller.syncEmployeePhones({}), {
      domain: 'ORG_PERSON',
      action: 'syncEmployeePhones',
    });
    expect(fakeEmployeeService.syncPhonesFromWecom).not.toHaveBeenCalled();
  });

  it('MONO：配对指认 assignPairing / autoPair 始终允许（本地运营）', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const caller = createCaller();
    await caller.assignPairing({ staffId: 'st1', employeeId: 'e1' });
    await caller.autoPair({});
    expect(fakePairingService.assign).toHaveBeenCalledWith('st1', 'e1');
    expect(fakePairingService.autoPair).toHaveBeenCalledTimes(1);
  });
});
