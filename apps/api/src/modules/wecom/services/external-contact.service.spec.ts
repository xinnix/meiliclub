import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ExternalContactService } from './external-contact.service';

/**
 * 归属销售自动化语义（加好友那一刻按回调 UserID 反查 Employee）：
 * - 新客 create 带 ownerEmployeeId（首属自动）
 * - 已有归属不覆盖（改派人工，OneID 同款仅空写思想）
 * - 员工未建档/停用（isActive=false）不归属，保持无主（无主任务全员可见）
 */
function createService() {
  const contact = {
    findUnique: vi.fn(async () => null),
    findFirst: vi.fn(async () => null),
    update: vi.fn(async (args: any) => ({
      id: args.where.id,
      ownerEmployeeId: null,
      ...args.data,
    })),
    create: vi.fn(async (args: any) => ({ id: 'c-new', ownerEmployeeId: null, ...args.data })),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const employee = {
    findUnique: vi.fn(async () => null),
  };
  const liveCode = {
    findUnique: vi.fn(async () => null),
  };
  const acquisitionLink = {
    findUnique: vi.fn(async () => null),
  };
  const prisma: any = {
    contact,
    employee,
    liveCode,
    acquisitionLink,
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const settings: any = { get: vi.fn(() => 'secret_demo') };
  const eventService: any = { emit: vi.fn(async () => ({})) };
  const wecomApi: any = {
    getAccessToken: vi.fn(async () => 'token_demo'),
    markTags: vi.fn(async () => ({})),
  };
  const welcomeMessage: any = { sendWelcome: vi.fn(async () => ({})) };
  const oneidMerge: any = { syncExternalContact: vi.fn(async () => ({})) };
  const channelBinding: any = { applyWecomAdd: vi.fn(async () => undefined) };
  const service = new ExternalContactService(
    prisma,
    settings,
    eventService,
    wecomApi,
    welcomeMessage,
    oneidMerge,
    channelBinding,
  );
  return {
    service,
    prisma,
    contact,
    employee,
    liveCode,
    acquisitionLink,
    eventService,
    wecomApi,
    welcomeMessage,
    oneidMerge,
    channelBinding,
  };
}

/** 标准加好友回调（UserID = 添加方企微成员 userid） */
const addEvent = (overrides: Record<string, string> = {}) => ({
  ChangeType: 'add_external_contact',
  ExternalUserID: 'woExt1',
  UserID: 'empWecom1',
  ...overrides,
});

describe('ExternalContactService 归属销售自动化', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService();
  });

  it('新客加好友：create 带 ownerEmployeeId（首属自动）', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'emp1', isActive: true });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    expect(ctx.employee.findUnique).toHaveBeenCalledWith({
      where: { wecomUserid: 'empWecom1' },
      select: { id: true, isActive: true },
    });
    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBe('emp1');
    expect(data.externalUserId).toBe('woExt1');
  });

  it('已有归属的存量客户：保持既有归属不覆盖（改派人工）', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'emp1', isActive: true });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: 'emp-admin',
      utmSource: null,
      metadata: null,
      tags: null,
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBe('emp-admin');
    expect(ctx.contact.create).not.toHaveBeenCalled();
  });

  it('无主存量客户再加好友：自动补归属', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'emp1', isActive: true });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: null,
      utmSource: null,
      metadata: null,
      tags: null,
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBe('emp1');
  });

  it('员工未建档：不写归属，保持无主', async () => {
    ctx.employee.findUnique.mockResolvedValue(null);

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBeUndefined();
  });

  it('员工已停用（isActive=false）：不写归属', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'emp2', isActive: false });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBeUndefined();
  });

  it('回调缺 UserID（异常报文）：不查 Employee', async () => {
    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      addEvent({ UserID: undefined as any }),
    );

    expect(ctx.employee.findUnique).not.toHaveBeenCalled();
    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBeUndefined();
  });

  it('del_external_contact：清 externalUserId + 流失标记，不涉及归属逻辑', async () => {
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1', metadata: { liveCodeId: 'lc1' } });

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      { ChangeType: 'del_external_contact', ExternalUserID: 'woExt1' },
    );

    expect(ctx.employee.findUnique).not.toHaveBeenCalled();
    expect(ctx.contact.findFirst).toHaveBeenCalledWith({
      where: { OR: [{ openId: 'woExt1' }, { externalUserId: 'woExt1' }] },
      select: { id: true, metadata: true },
    });
    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.externalUserId).toBeNull();
    expect(data.metadata.liveCodeId).toBe('lc1'); // 既有 metadata 保留
    expect(data.metadata.lostExternalAt).toBeTruthy();
    expect(ctx.eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'lifecycle.friend_lost',
        contactId: 'c1',
        externalUserId: 'woExt1',
        payload: { corpId: 'corp_demo' },
      }),
    );
  });

  it('del_external_contact：清欢迎语幂等/状态字段，重加后可重新发欢迎语', async () => {
    ctx.contact.findFirst.mockResolvedValue({
      id: 'c1',
      metadata: {
        liveCodeId: 'lc1',
        welcomeSentAt: '2026-01-01T00:00:00.000Z',
        welcomeAttemptAt: '2026-01-01T00:00:00.000Z',
        welcomeStatus: 'SENT',
        welcomeError: 'old',
        welcomeCouponToken: 'tok',
      },
    });

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      { ChangeType: 'del_external_contact', ExternalUserID: 'woExt1' },
    );

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.metadata.welcomeSentAt).toBeUndefined();
    expect(data.metadata.welcomeAttemptAt).toBeUndefined();
    expect(data.metadata.welcomeStatus).toBeUndefined();
    expect(data.metadata.welcomeError).toBeUndefined();
    // 其余元数据保留（福利 token / 活码归因）
    expect(data.metadata.welcomeCouponToken).toBe('tok');
    expect(data.metadata.liveCodeId).toBe('lc1');
  });

  it('del_external_contact 未匹配档案：仅打点，不改数据', async () => {
    ctx.contact.findFirst.mockResolvedValue(null);

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      { ChangeType: 'del_external_contact', ExternalUserID: 'woExt1' },
    );

    expect(ctx.contact.update).not.toHaveBeenCalled();
    expect(ctx.eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'lifecycle.friend_lost', externalUserId: 'woExt1' }),
    );
  });

  it('回流再加好友：清 lostExternalAt 流失标记（归属路由恢复）', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'emp1', isActive: true });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: 'emp1',
      utmSource: null,
      metadata: { lostExternalAt: '2026-10-01T00:00:00.000Z' },
      tags: null,
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.externalUserId).toBe('woExt1');
    expect(data.metadata.lostExternalAt).toBeNull();
  });

  it('加好友归并后挂接渠道绑定：按接待成员反查美容师（A-P3）', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'emp1', isActive: true });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    await vi.waitFor(() =>
      expect(ctx.channelBinding.applyWecomAdd).toHaveBeenCalledWith({
        externalUserId: 'woExt1',
        ownerWecomUserid: 'empWecom1',
      }),
    );
  });

  it('渠道绑定挂接失败不阻断回调（fire-and-forget 降级）', async () => {
    ctx.channelBinding.applyWecomAdd.mockRejectedValue(new Error('db down'));

    await expect(
      ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent()),
    ).resolves.toBeUndefined();
    await vi.waitFor(() => expect(ctx.channelBinding.applyWecomAdd).toHaveBeenCalled());
  });

  it('lc_ 活码 state：仍匹配 LiveCode，utmSource 写活码 state', async () => {
    ctx.liveCode.findUnique.mockResolvedValue({
      id: 'lc1',
      name: '门店活码',
      state: 'lc_abc123',
      status: 'ACTIVE',
      autoTags: [{ name: '门店活码' }],
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent({ State: 'lc_abc123' }));

    expect(ctx.acquisitionLink.findUnique).not.toHaveBeenCalled();
    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.utmSource).toBe('lc_abc123');
    expect(data.metadata).toMatchObject({ liveCodeId: 'lc1', welcomeScene: 'DEFAULT' });
  });

  it('ca_ 获客链接 state（ACTIVE）：写 utmSource=短码 + metadata.acquisitionLinkId/Name + 事件 payload', async () => {
    ctx.liveCode.findUnique.mockResolvedValue(null);
    ctx.acquisitionLink.findUnique.mockResolvedValue({
      id: 'al1',
      linkId: 'lnk_1',
      linkName: '双十二投放',
      customerChannel: 'ca_ab12cd',
      status: 'ACTIVE',
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent({ State: 'ca_ab12cd' }));

    expect(ctx.acquisitionLink.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { customerChannel: 'ca_ab12cd' } }),
    );
    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.utmSource).toBe('ca_ab12cd');
    expect(data.metadata).toMatchObject({
      acquisitionLinkId: 'al1',
      acquisitionLinkName: '双十二投放',
    });
    expect(ctx.eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'lifecycle.friend_added',
        payload: expect.objectContaining({
          acquisitionLinkId: 'al1',
          acquisitionLinkName: '双十二投放',
        }),
      }),
    );
    // 获客链接归因不写 ChannelBinding / 门店绑定
    await new Promise((r) => setTimeout(r, 0));
    expect(ctx.channelBinding.applyWecomAdd).not.toHaveBeenCalled();
  });

  it('ca_ 获客链接 state 命中已有 Contact：合并 metadata 并更新 utmSource', async () => {
    ctx.liveCode.findUnique.mockResolvedValue(null);
    ctx.acquisitionLink.findUnique.mockResolvedValue({
      id: 'al1',
      linkId: 'lnk_1',
      linkName: '双十二投放',
      customerChannel: 'ca_ab12cd',
      status: 'ACTIVE',
    });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: null,
      utmSource: 'old_source',
      metadata: { lostExternalAt: '2026-10-01T00:00:00.000Z' },
      tags: null,
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent({ State: 'ca_ab12cd' }));

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.utmSource).toBe('ca_ab12cd');
    expect(data.metadata).toMatchObject({
      acquisitionLinkId: 'al1',
      acquisitionLinkName: '双十二投放',
      lostExternalAt: null,
    });
  });

  it('未知 state（非活码/非 ca_）：不查获客链接，保持无归因，欢迎语场景归 DIRECT_CARD', async () => {
    ctx.liveCode.findUnique.mockResolvedValue(null);

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent({ State: 'other_x' }));

    expect(ctx.acquisitionLink.findUnique).not.toHaveBeenCalled();
    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.utmSource).toBeUndefined();
    expect(data.metadata).toEqual({ welcomeScene: 'DIRECT_CARD' });
  });

  it('回调 State 为空（线下扫码/搜索添加）→ welcomeScene=DIRECT_CARD 写入 metadata', async () => {
    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.metadata).toEqual({ welcomeScene: 'DIRECT_CARD' });
  });

  it('emp_ 员工个人码 state → welcomeScene=EMPLOYEE_ONLINE（命中 LiveCode 也写归因）', async () => {
    ctx.liveCode.findUnique.mockResolvedValue({
      id: 'lc-emp',
      name: '小程序顾问-emp1',
      state: 'emp_emp1',
      status: 'ACTIVE',
      autoTags: [],
    });

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      addEvent({ State: 'emp_emp1', WelcomeCode: 'WC1' }),
    );

    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.metadata).toMatchObject({ liveCodeId: 'lc-emp', welcomeScene: 'EMPLOYEE_ONLINE' });
    expect(ctx.welcomeMessage.sendWelcome).toHaveBeenCalledWith(
      expect.objectContaining({ welcomeScene: 'EMPLOYEE_ONLINE' }),
    );
  });

  it('ap_ 顾问插件码 state → welcomeScene=EMPLOYEE_ONLINE', async () => {
    ctx.liveCode.findUnique.mockResolvedValue({
      id: 'lc-ap',
      name: '小程序顾问插件-emp1',
      state: 'ap_abcdef123456',
      status: 'ACTIVE',
      autoTags: [],
    });

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      addEvent({ State: 'ap_abcdef123456', WelcomeCode: 'WC1' }),
    );

    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.metadata).toMatchObject({ welcomeScene: 'EMPLOYEE_ONLINE' });
    expect(ctx.welcomeMessage.sendWelcome).toHaveBeenCalledWith(
      expect.objectContaining({ welcomeScene: 'EMPLOYEE_ONLINE' }),
    );
  });

  it('已有 Contact 回流：覆盖 metadata.welcomeScene', async () => {
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: null,
      utmSource: null,
      metadata: { welcomeScene: 'DIRECT_CARD' },
      tags: null,
    });
    ctx.liveCode.findUnique.mockResolvedValue({
      id: 'lc-ap',
      name: '小程序顾问插件-emp1',
      state: 'ap_abcdef123456',
      status: 'ACTIVE',
      autoTags: [],
    });

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      addEvent({ State: 'ap_abcdef123456' }),
    );

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.metadata).toMatchObject({ welcomeScene: 'EMPLOYEE_ONLINE' });
  });

  it('ca_ 获客链接命中 → welcomeScene=DEFAULT；空 State 带 WelcomeCode → sendWelcome 收 DIRECT_CARD', async () => {
    ctx.liveCode.findUnique.mockResolvedValue(null);
    ctx.acquisitionLink.findUnique.mockResolvedValue({
      id: 'al1',
      linkId: 'lnk_1',
      linkName: '双十二投放',
      customerChannel: 'ca_ab12cd',
      status: 'ACTIVE',
    });

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      addEvent({ State: 'ca_ab12cd', WelcomeCode: 'WC1' }),
    );
    const caData = ctx.contact.create.mock.calls[0][0].data;
    expect(caData.metadata).toMatchObject({ welcomeScene: 'DEFAULT' });
    expect(ctx.welcomeMessage.sendWelcome).toHaveBeenCalledWith(
      expect.objectContaining({ welcomeScene: 'DEFAULT' }),
    );

    ctx.contact.create.mockClear();
    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      addEvent({ State: '', WelcomeCode: 'WC2' }),
    );
    const directData = ctx.contact.create.mock.calls[0][0].data;
    expect(directData.metadata).toEqual({ welcomeScene: 'DIRECT_CARD' });
    expect(ctx.welcomeMessage.sendWelcome).toHaveBeenLastCalledWith(
      expect.objectContaining({ welcomeScene: 'DIRECT_CARD' }),
    );
  });

  it('ca_ state 命中 DELETED 链接：不归因（视为未知）', async () => {
    ctx.liveCode.findUnique.mockResolvedValue(null);
    ctx.acquisitionLink.findUnique.mockResolvedValue({
      id: 'al1',
      linkId: 'lnk_1',
      linkName: '已删链接',
      customerChannel: 'ca_dead01',
      status: 'DELETED',
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent({ State: 'ca_dead01' }));

    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.utmSource).toBeUndefined();
    expect(data.metadata).toEqual({ welcomeScene: 'DIRECT_CARD' });
  });

  it('归属与活码归因并存：state + UserID 双归因同时生效', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'emp1', isActive: true });
    ctx.liveCode.findUnique.mockResolvedValue({
      id: 'lc1',
      name: '门店活码',
      state: 'shop01',
      status: 'ACTIVE',
      autoTags: [],
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent({ State: 'shop01' }));

    const data = ctx.contact.create.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBe('emp1');
    expect(data.utmSource).toBe('shop01');
  });
});

describe('ExternalContactService 企微离职继承相关事件', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService();
  });

  const mockEmployees = (byKey: Record<string, any>) => {
    (ctx.employee.findUnique as any).mockImplementation(async ({ where }: any) => {
      if (where?.wecomUserid != null) return byKey[`wecom:${where.wecomUserid}`] ?? null;
      if (where?.id != null) return byKey[`id:${where.id}`] ?? null;
      return null;
    });
  };

  it('del_follow_user：仅写 metadata 审计标记，保留原 metadata，不改 ownerEmployeeId', async () => {
    ctx.contact.findFirst.mockResolvedValue({
      id: 'c1',
      metadata: { liveCodeId: 'lc1' },
    });
    mockEmployees({ 'wecom:empWecom1': { id: 'emp1' } });

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      {
        ChangeType: 'del_follow_user',
        ExternalUserID: 'woExt1',
        UserID: 'empWecom1',
      },
    );

    expect(ctx.contact.findFirst).toHaveBeenCalledWith({
      where: { OR: [{ openId: 'woExt1' }, { externalUserId: 'woExt1' }] },
      select: { id: true, metadata: true },
    });
    expect(ctx.contact.update).toHaveBeenCalledTimes(1);
    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBeUndefined();
    expect(data.metadata).toMatchObject({
      liveCodeId: 'lc1',
      followUserRemovedBy: 'empWecom1',
      followUserRemovedEmployeeId: 'emp1',
    });
    expect(data.metadata.followUserRemovedAt).toBeTruthy();
    expect(ctx.channelBinding.applyWecomAdd).not.toHaveBeenCalled();
  });

  it('del_follow_user 未匹配到 Contact：仅记日志，不改数据', async () => {
    ctx.contact.findFirst.mockResolvedValue(null);

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      { ChangeType: 'del_follow_user', ExternalUserID: 'woExt1', UserID: 'empWecom1' },
    );

    expect(ctx.contact.update).not.toHaveBeenCalled();
    expect(ctx.contact.findUnique).not.toHaveBeenCalled();
  });

  it('transfer_fail：无副作用（不查/不改 Contact/Employee，不改归属）', async () => {
    await expect(
      ctx.service.handleChangeEvent(
        { corpId: 'corp_demo' },
        {
          ChangeType: 'transfer_fail',
          ExternalUserID: 'woExt1',
          UserID: 'empWecom1',
          FailReason: 'CUSTOMER_REFUSED',
        },
      ),
    ).resolves.toBeUndefined();

    expect(ctx.contact.findFirst).not.toHaveBeenCalled();
    expect(ctx.contact.update).not.toHaveBeenCalled();
    expect(ctx.contact.create).not.toHaveBeenCalled();
    expect(ctx.employee.findUnique).not.toHaveBeenCalled();
    expect(ctx.eventService.emit).not.toHaveBeenCalled();
  });

  it('add_external_contact：原 owner 仍 active 时不改派（维持仅空写不覆盖）', async () => {
    mockEmployees({
      'wecom:empWecom1': { id: 'emp1', isActive: true },
      'id:emp-old': { id: 'emp-old', isActive: true },
    });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: 'emp-old',
      utmSource: null,
      metadata: { liveCodeId: 'lc1' },
      tags: null,
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBe('emp-old');
    expect(data.metadata.ownerReassignedReason).toBeUndefined();
  });

  it('add_external_contact：原 owner 已停用且添加方在职 → 改派并写审计 metadata', async () => {
    mockEmployees({
      'wecom:empWecom1': { id: 'emp1', isActive: true },
      'id:emp-old': { id: 'emp-old', isActive: false },
    });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: 'emp-old',
      utmSource: null,
      metadata: { liveCodeId: 'lc1' },
      tags: null,
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBe('emp1');
    expect(data.metadata).toMatchObject({
      liveCodeId: 'lc1',
      ownerReassignedReason: 'PREVIOUS_OWNER_INACTIVE',
      ownerReassignedFrom: 'emp-old',
    });
    expect(data.metadata.ownerReassignedAt).toBeTruthy();
    // 只更新一次 Contact，不重复写
    expect(ctx.contact.update).toHaveBeenCalledTimes(1);
  });

  it('add_half_external_contact：同样支持原 owner 已停用时改派', async () => {
    mockEmployees({
      'wecom:empWecom1': { id: 'emp1', isActive: true },
      'id:emp-old': { id: 'emp-old', isActive: false },
    });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: 'emp-old',
      utmSource: null,
      metadata: null,
      tags: null,
    });

    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      addEvent({ ChangeType: 'add_half_external_contact' }),
    );

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBe('emp1');
    expect(data.metadata).toMatchObject({
      ownerReassignedReason: 'PREVIOUS_OWNER_INACTIVE',
      ownerReassignedFrom: 'emp-old',
    });
  });

  it('add_external_contact：原 owner 已停用但添加方也停用/未建档 → 不改派', async () => {
    mockEmployees({
      'wecom:empWecom1': { id: 'emp1', isActive: false },
      'id:emp-old': { id: 'emp-old', isActive: false },
    });
    ctx.contact.findUnique.mockResolvedValue({
      id: 'c1',
      ownerEmployeeId: 'emp-old',
      utmSource: null,
      metadata: null,
      tags: null,
    });

    await ctx.service.handleChangeEvent({ corpId: 'corp_demo' }, addEvent());

    const data = ctx.contact.update.mock.calls[0][0].data;
    expect(data.ownerEmployeeId).toBe('emp-old');
    expect(data.metadata.ownerReassignedReason).toBeUndefined();
  });
});
