import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@meiliclub/database';
import { NotifyService } from './notify.service';
import type { WecomSendResult } from './wecom-app-message.sender';

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('unique violation', {
    code: 'P2002',
    clientVersion: '7.2.0',
  });
}

function buildService(
  opts: {
    settings?: Record<string, string | undefined>;
    sendResult?: WecomSendResult;
    existingRow?: Record<string, any> | null;
  } = {},
) {
  const row = (overrides: Record<string, any> = {}) => ({
    id: 'n1',
    bizType: 'STAFF.BEAUTICIAN_BOUND',
    channel: 'WECOM_APP',
    recipientType: 'STAFF',
    recipientId: 'emp_1',
    wecomUserid: 'zhangxl',
    title: '新顾客绑定',
    body: '顾客「小美」已绑定为您的新顾客',
    linkAppid: 'wx379969ae538733fc',
    linkPage: 'pages/customer/detail?id=u1',
    payload: null,
    status: 'PENDING',
    retryCount: 0,
    error: null,
    sentAt: null,
    ...overrides,
  });

  const notification = {
    create: vi.fn().mockImplementation(async ({ data }: any) => row(data)),
    update: vi.fn().mockImplementation(async ({ data }: any) => row(data)),
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(opts.existingRow ?? null),
  };
  const channelBinding = { findUnique: vi.fn().mockResolvedValue(null) };
  const user = { findUnique: vi.fn().mockResolvedValue(null) };
  const employee = { findUnique: vi.fn().mockResolvedValue(null) };
  const settings = {
    get: (k: string) => (opts.settings ?? {})[k],
  };
  const sender = {
    sendStaffCard: vi.fn().mockResolvedValue(opts.sendResult ?? { status: 'SENT' }),
  };
  const service = new NotifyService(
    { notification, channelBinding, user, employee } as any,
    settings as any,
    sender as any,
  );
  return { service, notification, channelBinding, user, employee, settings, sender, row };
}

const baseDispatch = {
  bizType: 'STAFF.BEAUTICIAN_BOUND',
  recipientType: 'STAFF' as const,
  recipientId: 'emp_1',
  wecomUserid: 'zhangxl',
  title: '新顾客绑定',
  body: '顾客「小美」已绑定为您的新顾客',
  linkAppid: 'wx379969ae538733fc',
  linkPage: 'pages/customer/detail?id=u1',
  dedupeKey: 'STAFF.BEAUTICIAN_BOUND:evt_1',
};

describe('NotifyService.dispatch 幂等', () => {
  it('同一 dedupeKey 第二次落库 P2002 → 静默跳过，只发送一次', async () => {
    const { service, notification, sender } = buildService();
    notification.create
      .mockImplementationOnce(async ({ data }: any) => ({ ...data, id: 'n1' }))
      .mockRejectedValueOnce(p2002());

    const first = await service.dispatch(baseDispatch);
    const second = await service.dispatch(baseDispatch);

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(notification.create).toHaveBeenCalledTimes(2);
    expect(sender.sendStaffCard).toHaveBeenCalledTimes(1);
  });

  it('发送成功 → 更新 SENT + sentAt', async () => {
    const { service, notification, sender } = buildService();
    await service.dispatch(baseDispatch);
    expect(sender.sendStaffCard).toHaveBeenCalledWith('zhangxl', {
      title: baseDispatch.title,
      body: baseDispatch.body,
      appid: baseDispatch.linkAppid,
      page: baseDispatch.linkPage,
    });
    expect(notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'n1' },
        data: expect.objectContaining({ status: 'SENT', error: null, sentAt: expect.any(Date) }),
      }),
    );
  });

  it('降级纯文本已发送（SENT + FALLBACK_TEXT）→ error 保留降级标记便于管理端识别', async () => {
    const { service, notification } = buildService({
      sendResult: { status: 'SENT', error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207) ...' },
    });
    const res = await service.dispatch(baseDispatch);
    expect(res?.status).toBe('SENT');
    expect(notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SENT',
          error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207) ...',
          sentAt: expect.any(Date),
        }),
      }),
    );
  });

  it('发送失败不抛给业务方 → 落 FAILED + error', async () => {
    const { service, notification } = buildService({
      sendResult: { status: 'FAILED', error: 'network down' },
    });
    const res = await service.dispatch(baseDispatch);
    expect(res).not.toBeNull();
    expect(notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED', error: 'network down' }),
      }),
    );
  });

  it('开关关闭 → 不下发也不落库', async () => {
    const { service, notification, sender } = buildService({
      settings: { NOTIFY_BEAUTICIAN_BOUND_ENABLED: 'false' },
    });
    const res = await service.dispatch(baseDispatch);
    expect(res).toBeNull();
    expect(notification.create).not.toHaveBeenCalled();
    expect(sender.sendStaffCard).not.toHaveBeenCalled();
  });

  it('显式 skipReason → 直接落 SKIPPED，不调 sender', async () => {
    const { service, notification, sender } = buildService();
    const res = await service.dispatch({
      ...baseDispatch,
      wecomUserid: null,
      skipReason: 'SKIPPED_NO_WECOM_USERID',
    });
    expect(res?.status).toBe('SKIPPED');
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SKIPPED', error: 'SKIPPED_NO_WECOM_USERID' }),
      }),
    );
    expect(sender.sendStaffCard).not.toHaveBeenCalled();
  });
});

describe('NotifyService.handleEvent（channel.beautician_bound）', () => {
  it('binding → StoreStaff → Employee.wecomUserid，生成一条跳顾客详情的通知', async () => {
    const { service, notification, channelBinding, user } = buildService();
    channelBinding.findUnique.mockResolvedValue({
      id: 'b1',
      userId: 'u1',
      storeId: 's1',
      storeStaffId: 'st1',
      store: { name: '滨江店' },
      storeStaff: {
        id: 'st1',
        employee: { id: 'emp_1', wecomUserid: 'zhangxl', name: '张小丽' },
      },
    });
    user.findUnique.mockResolvedValue({ id: 'u1', nickname: '小美' });

    await service.handleEvent({
      id: 'evt_1',
      type: 'channel.beautician_bound',
      userId: 'u1',
      payload: { bindingId: 'b1', storeStaffId: 'st1', employeeId: 'emp_1', source: 'WECOM_ADD' },
    } as any);

    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          bizType: 'STAFF.BEAUTICIAN_BOUND',
          channel: 'WECOM_APP',
          recipientType: 'STAFF',
          recipientId: 'emp_1',
          wecomUserid: 'zhangxl',
          title: '新顾客绑定',
          body: '顾客「小美」已绑定为您的新顾客（滨江店）',
          linkAppid: 'wx379969ae538733fc',
          linkPage: 'pages/customer/detail?id=u1',
          dedupeKey: 'STAFF.BEAUTICIAN_BOUND:evt_1',
        }),
      }),
    );
  });

  it('Employee 缺 wecomUserid → 记 SKIPPED 并记日志', async () => {
    const { service, notification, channelBinding, sender } = buildService();
    channelBinding.findUnique.mockResolvedValue({
      id: 'b1',
      userId: 'u1',
      storeId: 's1',
      storeStaffId: 'st1',
      store: { name: '滨江店' },
      storeStaff: { id: 'st1', employee: { id: 'emp_1', wecomUserid: null, name: '张小丽' } },
    });

    await service.handleEvent({
      id: 'evt_2',
      type: 'channel.beautician_bound',
      userId: 'u1',
      payload: { bindingId: 'b1', storeStaffId: 'st1', employeeId: 'emp_1', source: 'WECOM_ADD' },
    } as any);

    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SKIPPED', error: 'SKIPPED_NO_WECOM_USERID' }),
      }),
    );
    expect(sender.sendStaffCard).not.toHaveBeenCalled();
  });
});

describe('NotifyService.retryOne', () => {
  const degradedRow = {
    id: 'n3',
    bizType: 'STAFF.BEAUTICIAN_BOUND',
    channel: 'WECOM_APP',
    recipientType: 'STAFF',
    recipientId: 'emp_1',
    wecomUserid: 'zhangxl',
    title: '新顾客绑定',
    body: '顾客「小美」已绑定为您的新顾客',
    linkAppid: 'wx379969ae538733fc',
    linkPage: 'pages/customer/detail?id=u1',
    status: 'SENT',
    retryCount: 0,
    error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207) invalid miniprogram appid',
    sentAt: new Date(),
  };

  it('降级纯文本的 SENT 允许重试并重发卡片，成功后清空降级标记', async () => {
    const { service, notification, sender } = buildService({
      existingRow: degradedRow,
      sendResult: { status: 'SENT' },
    });
    const res = await service.retryOne('n3');
    expect(sender.sendStaffCard).toHaveBeenCalledWith('zhangxl', {
      title: degradedRow.title,
      body: degradedRow.body,
      appid: degradedRow.linkAppid,
      page: degradedRow.linkPage,
    });
    expect(res.error).toBeNull();
    expect(notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SENT', error: null }),
      }),
    );
  });

  it('降级纯文本重试仍被拒 → 保持 SENT 且更新降级标记', async () => {
    const { service, notification } = buildService({
      existingRow: degradedRow,
      sendResult: { status: 'SENT', error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207) again' },
    });
    const res = await service.retryOne('n3');
    expect(res.status).toBe('SENT');
    expect(notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SENT',
          error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207) again',
        }),
      }),
    );
  });

  it('正常 SENT 为终态，重试直接返回不重发', async () => {
    const { service, sender, notification } = buildService({
      existingRow: { ...degradedRow, error: null },
    });
    const res = await service.retryOne('n3');
    expect(res.id).toBe('n3');
    expect(sender.sendStaffCard).not.toHaveBeenCalled();
    expect(notification.update).not.toHaveBeenCalled();
  });
});

describe('NotifyService.retryFailed', () => {
  it('扫 FAILED && retryCount<3，重发成功更新 SENT 并 retryCount+1', async () => {
    const failedRow = {
      id: 'n2',
      bizType: 'STAFF.BEAUTICIAN_BOUND',
      channel: 'WECOM_APP',
      recipientType: 'STAFF',
      recipientId: 'emp_1',
      wecomUserid: 'zhangxl',
      title: 't',
      body: 'b',
      linkAppid: 'a',
      linkPage: 'pages/customer/detail?id=u1',
      status: 'FAILED',
      retryCount: 1,
      error: 'err',
      sentAt: null,
    };
    const { service, notification, sender } = buildService();
    notification.findMany.mockResolvedValue([failedRow]);
    notification.update.mockImplementation(async ({ data }: any) => ({ ...failedRow, ...data }));

    const res = await service.retryFailed();

    expect(res).toEqual({ retried: 1, sent: 1 });
    expect(notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'FAILED', retryCount: { lt: 3 }, channel: 'WECOM_APP' },
      }),
    );
    expect(sender.sendStaffCard).toHaveBeenCalledTimes(1);
    expect(notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SENT',
          retryCount: { increment: 1 },
          sentAt: expect.any(Date),
        }),
      }),
    );
  });
});
