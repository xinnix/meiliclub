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
  const service = new ExternalContactService(
    prisma,
    settings,
    eventService,
    wecomApi,
    welcomeMessage,
    oneidMerge,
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

  it('del_external_contact 不涉及归属逻辑', async () => {
    await ctx.service.handleChangeEvent(
      { corpId: 'corp_demo' },
      { ChangeType: 'del_external_contact', ExternalUserID: 'woExt1' },
    );

    expect(ctx.employee.findUnique).not.toHaveBeenCalled();
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { openId: 'woExt1' },
      data: { externalUserId: null },
    });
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
