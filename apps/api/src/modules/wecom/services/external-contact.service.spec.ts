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
  const prisma: any = {
    contact,
    employee,
    liveCode,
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
