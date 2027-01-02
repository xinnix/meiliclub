import { afterEach, describe, expect, it, vi } from 'vitest';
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
  const storeStaff = { findUnique: vi.fn().mockResolvedValue(null) };
  const store = { findUnique: vi.fn().mockResolvedValue(null) };
  const user = { findUnique: vi.fn().mockResolvedValue(null) };
  const employee = { findUnique: vi.fn().mockResolvedValue(null) };
  const contact = {
    findUnique: vi.fn().mockResolvedValue(null),
    findFirst: vi.fn().mockResolvedValue(null),
  };
  const settings = {
    get: (k: string) => (opts.settings ?? {})[k],
  };
  const sender = {
    sendStaffCard: vi.fn().mockResolvedValue(opts.sendResult ?? { status: 'SENT' }),
  };
  const fileStorage = {
    upload: vi.fn().mockResolvedValue({
      url: 'https://cdn.example.com/images/contact-avatar/avatar.jpg',
      fileName: 'contact-avatar.jpg',
      fileSize: 5,
      mimeType: 'image/jpeg',
    }),
  };
  const service = new NotifyService(
    { notification, channelBinding, storeStaff, store, user, employee, contact } as any,
    settings as any,
    sender as any,
    fileStorage as any,
  );
  return {
    service,
    notification,
    channelBinding,
    storeStaff,
    store,
    user,
    employee,
    contact,
    settings,
    sender,
    fileStorage,
    row,
  };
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

afterEach(() => {
  vi.unstubAllGlobals();
});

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

  it('跨店随美容师切换事件（storeSwitched=true）：通知取新绑定门店与新美容师，不给顾客新增推送', async () => {
    const { service, notification, channelBinding, user } = buildService();
    channelBinding.findUnique.mockResolvedValue({
      id: 'b-new',
      userId: 'u1',
      storeId: 's2',
      storeStaffId: 'st2',
      store: { name: '滨江二店' },
      storeStaff: {
        id: 'st2',
        employee: { id: 'emp_2', wecomUserid: 'limei', name: '李美容师' },
      },
    });
    user.findUnique.mockResolvedValue({ id: 'u1', nickname: '小美' });

    await service.handleEvent({
      id: 'evt_switch',
      type: 'channel.beautician_bound',
      userId: 'u1',
      payload: {
        bindingId: 'b-new',
        storeStaffId: 'st2',
        employeeId: 'emp_2',
        storeId: 's2',
        source: 'WECOM_ADD',
        storeSwitched: true,
        previousStoreId: 's1',
        previousStoreStaffId: 'st1',
      },
    } as any);

    expect(channelBinding.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'b-new' } }),
    );
    expect(notification.create).toHaveBeenCalledTimes(1);
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recipientType: 'STAFF',
          recipientId: 'emp_2',
          wecomUserid: 'limei',
          body: '顾客「小美」已绑定为您的新顾客（滨江二店）',
          dedupeKey: 'STAFF.BEAUTICIAN_BOUND:evt_switch',
        }),
      }),
    );
  });

  it('离职交接批量迁移事件（source=ADMIN_HANDOVER）不推送「新顾客绑定」通知', async () => {
    const { service, notification, channelBinding } = buildService();
    const res = await service.handleEvent({
      id: 'evt_handover',
      type: 'channel.beautician_bound',
      userId: 'u1',
      payload: {
        bindingId: 'b1',
        storeStaffId: 'st2',
        employeeId: 'emp_2',
        source: 'ADMIN_HANDOVER',
        previousStoreStaffId: 'st1',
      },
    } as any);
    expect(res).toBeNull();
    expect(channelBinding.findUnique).not.toHaveBeenCalled();
    expect(notification.create).not.toHaveBeenCalled();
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

  it('User 昵称空 → 回退 Contact.nickname，头像转存后写入 payload 并随卡片发送', async () => {
    const { service, notification, channelBinding, user, contact, sender, fileStorage } =
      buildService();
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
    user.findUnique.mockResolvedValue({ id: 'u1', nickname: '  ' });
    contact.findUnique.mockResolvedValue({
      id: 'c1',
      nickname: ' 企微小美 ',
      avatarUrl: 'http://wx.qlogo.cn/mmhead/demo/0',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]),
      })),
    );

    await service.handleEvent({
      id: 'evt_3',
      type: 'channel.beautician_bound',
      userId: 'u1',
      contactId: 'c1',
      externalUserId: 'woExt1',
      payload: { bindingId: 'b1', employeeId: 'emp_1' },
    } as any);

    expect(contact.findUnique).toHaveBeenCalledWith({
      where: { id: 'c1' },
      select: { id: true, nickname: true, avatarUrl: true },
    });
    expect(fileStorage.upload).toHaveBeenCalledWith(
      expect.objectContaining({ mimetype: 'image/jpeg', originalname: 'contact-avatar.jpg' }),
      'images/contact-avatar',
    );
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          body: '顾客「企微小美」已绑定为您的新顾客（滨江店）',
          payload: expect.objectContaining({
            contactId: 'c1',
            avatarUrl: 'https://cdn.example.com/images/contact-avatar/avatar.jpg',
          }),
        }),
      }),
    );
    expect(sender.sendStaffCard).toHaveBeenCalledWith(
      'zhangxl',
      expect.objectContaining({
        avatarUrl: 'https://cdn.example.com/images/contact-avatar/avatar.jpg',
      }),
    );
  });

  it('User 与 Contact 昵称都空 → 「新顾客」兜底；头像下载失败降级无图仍出卡', async () => {
    const { service, notification, channelBinding, user, contact, sender, fileStorage } =
      buildService();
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
    user.findUnique.mockResolvedValue({ id: 'u1', nickname: null });
    contact.findFirst.mockResolvedValue({
      id: 'c1',
      nickname: '   ',
      avatarUrl: 'http://wx.qlogo.cn/mmhead/demo/0',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404 })),
    );

    await service.handleEvent({
      id: 'evt_4',
      type: 'channel.beautician_bound',
      userId: 'u1',
      payload: { bindingId: 'b1', employeeId: 'emp_1' },
    } as any);

    expect(fileStorage.upload).not.toHaveBeenCalled();
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          body: '顾客「新顾客」已绑定为您的新顾客（滨江店）',
          payload: expect.not.objectContaining({ avatarUrl: expect.anything() }),
        }),
      }),
    );
    const sentCard = sender.sendStaffCard.mock.calls[0][1];
    expect(sentCard.avatarUrl).toBeUndefined();
  });

  it('按 event.externalUserId 回退定位 Contact（无 contactId 时）', async () => {
    const { service, channelBinding, user, contact } = buildService();
    channelBinding.findUnique.mockResolvedValue({
      id: 'b1',
      userId: 'u1',
      storeId: null,
      storeStaffId: 'st1',
      store: null,
      storeStaff: { id: 'st1', employee: { id: 'emp_1', wecomUserid: 'zhangxl', name: '张' } },
    });
    user.findUnique.mockResolvedValue({ id: 'u1', nickname: null });
    contact.findUnique.mockImplementation(async ({ where }: any) =>
      where.externalUserId === 'woExt9'
        ? { id: 'c9', nickname: '外部昵称', avatarUrl: null }
        : null,
    );

    await service.handleEvent({
      id: 'evt_5',
      type: 'channel.beautician_bound',
      userId: 'u1',
      externalUserId: 'woExt9',
      payload: { bindingId: 'b1', employeeId: 'emp_1' },
    } as any);

    expect(contact.findUnique).toHaveBeenCalledWith({
      where: { externalUserId: 'woExt9' },
      select: { id: true, nickname: true, avatarUrl: true },
    });
    expect(contact.findFirst).not.toHaveBeenCalled();
  });
});

describe('NotifyService.handleEvent（channel.beautician_switch_skipped）', () => {
  const skippedEvent = (overrides: Record<string, any> = {}) =>
    ({
      id: 'evt_skip_1',
      type: 'channel.beautician_switch_skipped',
      userId: 'u1',
      contactId: 'c1',
      externalUserId: 'woExt1',
      payload: {
        reason: 'REBIND_LIMIT_EXCEEDED',
        contactId: 'c1',
        externalUserId: 'woExt1',
        previousStoreId: 's-old',
        previousStoreStaffId: 'st-old',
        attemptedStoreId: 's-new',
        attemptedStoreStaffId: 'st-new',
      },
      ...overrides,
    }) as any;

  function mockSkipContext(ctx: ReturnType<typeof buildService>) {
    ctx.storeStaff.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.id === 'st-new') {
        return {
          id: 'st-new',
          employee: { id: 'emp_new', wecomUserid: 'limei', name: '李美容师' },
        };
      }
      if (where.id === 'st-old') return { name: '张小丽' };
      return null;
    });
    ctx.store.findUnique.mockResolvedValue({ name: '滨江老店' });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', nickname: '小美' });
  }

  it('解析 attemptedStoreStaffId → Employee.wecomUserid，文案含原门店/原美容师/原因，跳顾客详情', async () => {
    const ctx = buildService();
    mockSkipContext(ctx);

    await ctx.service.handleEvent(skippedEvent());

    expect(ctx.storeStaff.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'st-new' } }),
    );
    expect(ctx.store.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's-old' } }),
    );
    expect(ctx.notification.create).toHaveBeenCalledTimes(1);
    expect(ctx.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          bizType: 'STAFF.BEAUTICIAN_SWITCH_SKIPPED',
          channel: 'WECOM_APP',
          recipientType: 'STAFF',
          recipientId: 'emp_new',
          wecomUserid: 'limei',
          title: '顾客绑定未切换',
          body: '顾客「小美」扫码添加了你，但该顾客 12 个月内换绑次数已用完（2 次），绑定门店与美容师保持为【滨江老店 / 张小丽】，本次未切换到你的名下；建议引导顾客联系客服或由后台处理。',
          linkAppid: 'wx379969ae538733fc',
          linkPage: 'pages/customer/detail?id=u1',
          dedupeKey: 'STAFF.BEAUTICIAN_SWITCH_SKIPPED:evt_skip_1',
          status: 'PENDING',
        }),
      }),
    );
    expect(ctx.sender.sendStaffCard).toHaveBeenCalledWith(
      'limei',
      expect.objectContaining({ title: '顾客绑定未切换' }),
    );
  });

  it('原门店/原美容师查不到时省略名称；昵称缺省兜底「顾客」，文案不暴露内部 id/手机号', async () => {
    const ctx = buildService();
    ctx.storeStaff.findUnique.mockResolvedValue({
      id: 'st-new',
      employee: { id: 'emp_new', wecomUserid: 'limei', name: '李美容师' },
    });
    ctx.store.findUnique.mockResolvedValue(null);
    ctx.user.findUnique.mockResolvedValue({ id: 'u1', nickname: null });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      nickname: '企微昵称',
      avatarUrl: null,
    });

    await ctx.service.handleEvent(skippedEvent());

    const createData = ctx.notification.create.mock.calls[0][0].data;
    expect(createData.body).toBe(
      '顾客「企微昵称」扫码添加了你，但该顾客 12 个月内换绑次数已用完（2 次），绑定门店与美容师保持不变，本次未切换到你的名下；建议引导顾客联系客服或由后台处理。',
    );
    expect(createData.body).not.toContain('s-old');
    expect(createData.body).not.toContain('st-old');
    expect(createData.body).not.toContain('emp_new');

    const emptyCtx = buildService();
    emptyCtx.storeStaff.findUnique.mockResolvedValue({
      id: 'st-new',
      employee: { id: 'emp_new', wecomUserid: 'limei', name: '李美容师' },
    });
    await emptyCtx.service.handleEvent(skippedEvent({ id: 'evt_skip_empty', userId: undefined }));
    expect(emptyCtx.notification.create.mock.calls[0][0].data.body).toContain('顾客「顾客」');
  });

  it('接待美容师缺 wecomUserid → 落 SKIPPED_NO_WECOM_USERID，不调 sender', async () => {
    const ctx = buildService();
    mockSkipContext(ctx);
    ctx.storeStaff.findUnique.mockImplementation(async ({ where }: any) =>
      where.id === 'st-new'
        ? { id: 'st-new', employee: { id: 'emp_new', wecomUserid: null, name: '李美容师' } }
        : { name: '张小丽' },
    );

    await ctx.service.handleEvent(skippedEvent());

    expect(ctx.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SKIPPED', error: 'SKIPPED_NO_WECOM_USERID' }),
      }),
    );
    expect(ctx.sender.sendStaffCard).not.toHaveBeenCalled();
  });

  it('StoreStaff 未配对 Employee（或查不到）→ 忽略不落通知', async () => {
    const ctx = buildService();
    ctx.storeStaff.findUnique.mockResolvedValue({ id: 'st-new', employee: null });

    const res = await ctx.service.handleEvent(skippedEvent());

    expect(res).toBeNull();
    expect(ctx.notification.create).not.toHaveBeenCalled();
  });

  it('事件重放/重复回调：同一事件第二次落库 P2002 静默跳过，只发送一次', async () => {
    const ctx = buildService();
    mockSkipContext(ctx);
    ctx.notification.create
      .mockImplementationOnce(async ({ data }: any) => ({ ...ctx.row(data), id: 'n1' }))
      .mockRejectedValueOnce(p2002());

    const first = await ctx.service.handleEvent(skippedEvent());
    const second = await ctx.service.handleEvent(skippedEvent());

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(ctx.notification.create).toHaveBeenCalledTimes(2);
    expect(ctx.sender.sendStaffCard).toHaveBeenCalledTimes(1);
  });

  it('发送失败不抛出（不影响主流程）；非 REBIND_LIMIT_EXCEEDED 原因不推送', async () => {
    const failed = buildService({ sendResult: { status: 'FAILED', error: 'network down' } });
    mockSkipContext(failed);
    const res = await failed.service.handleEvent(skippedEvent());
    expect(res?.status).toBe('FAILED');

    const other = buildService();
    mockSkipContext(other);
    expect(
      await other.service.handleEvent(
        skippedEvent({ payload: { ...skippedEvent().payload, reason: 'OTHER' } }),
      ),
    ).toBeNull();
    expect(other.notification.create).not.toHaveBeenCalled();
  });

  it('仅此事件触发该通知：普通 beautician_bound 不走未切换通知', async () => {
    const ctx = buildService();
    ctx.channelBinding.findUnique.mockResolvedValue({
      id: 'b1',
      userId: 'u1',
      storeId: 's1',
      storeStaffId: 'st1',
      store: { name: '滨江店' },
      storeStaff: { id: 'st1', employee: { id: 'emp_1', wecomUserid: 'zhangxl', name: '张' } },
    });

    await ctx.service.handleEvent({
      id: 'evt_bound',
      type: 'channel.beautician_bound',
      userId: 'u1',
      payload: { bindingId: 'b1', storeStaffId: 'st1', source: 'WECOM_ADD' },
    } as any);

    expect(ctx.notification.create).toHaveBeenCalledTimes(1);
    expect(ctx.notification.create.mock.calls[0][0].data.bizType).toBe('STAFF.BEAUTICIAN_BOUND');
    expect(
      ctx.notification.create.mock.calls.some(
        (c: any) => c[0].data.bizType === 'STAFF.BEAUTICIAN_SWITCH_SKIPPED',
      ),
    ).toBe(false);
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
