import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelPairingService } from './channel-pairing.service';

/** 美容师 ↔ 企微成员手机号配对：命中写入、未命中/歧义进报表、不覆盖人工指认 */
function createCtx() {
  const storeStaff = {
    findMany: vi.fn(async () => [] as any[]),
    findUnique: vi.fn(async () => null as any),
    updateMany: vi.fn(async () => ({ count: 1 })),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
  };
  const employee = {
    findMany: vi.fn(async () => [] as any[]),
    findUnique: vi.fn(async () => null as any),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
  };
  const staffAccount = {
    findMany: vi.fn(async () => [] as any[]),
  };
  const prisma: any = { storeStaff, employee, staffAccount };
  return { service: new ChannelPairingService(prisma), storeStaff, employee, staffAccount };
}

describe('ChannelPairingService 自动配对', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('手机号命中唯一员工：写 employeeId 并计入已配对', async () => {
    ctx.storeStaff.findMany
      .mockResolvedValueOnce([{ id: 'st1', name: '甲', phone: '13800000001' }])
      .mockResolvedValueOnce([
        { id: 'st1', name: '甲', phone: '13800000001', storeId: 's1', employeeId: 'e1' },
      ]);
    ctx.employee.findMany.mockResolvedValue([{ id: 'e1', phone: '13800000001' }]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).toHaveBeenCalledWith({
      where: { id: 'st1', employeeId: null },
      data: { employeeId: 'e1' },
    });
    expect(result.paired).toBe(1);
    expect(result.report.pairedTotal).toBe(1);
  });

  it('手机号未命中员工：不写、报表标 NO_EMPLOYEE_MATCH', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      { id: 'st1', name: '甲', phone: '13800000001', storeId: 's1', employeeId: null },
    ]);
    ctx.employee.findMany.mockResolvedValue([]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(result.paired).toBe(0);
    expect(result.report.unpaired).toEqual([
      {
        id: 'st1',
        name: '甲',
        phone: '13800000001',
        storeId: 's1',
        reason: 'NO_EMPLOYEE_MATCH',
      },
    ]);
  });

  it('同号多员工：歧义跳过，报表标 AMBIGUOUS_PHONE（不猜）', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      { id: 'st1', name: '甲', phone: '13800000001', storeId: 's1', employeeId: null },
    ]);
    ctx.employee.findMany.mockResolvedValue([
      { id: 'e1', phone: '13800000001' },
      { id: 'e2', phone: '13800000001' },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(result.report.unpaired[0].reason).toBe('AMBIGUOUS_PHONE');
  });

  it('有唯一命中但尚未配对：报表标 MATCH_AVAILABLE（不误报未命中）', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      { id: 'st1', name: '甲', phone: '13800000001', storeId: 's1', employeeId: null },
    ]);
    ctx.employee.findMany.mockResolvedValue([{ id: 'e1', phone: '13800000001' }]);

    const report = await ctx.service.getReport();

    expect(report.unpaired[0].reason).toBe('MATCH_AVAILABLE');
  });

  it('无手机号：报表标 NO_PHONE', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      { id: 'st1', name: '甲', phone: null, storeId: 's1', employeeId: null },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(result.paired).toBe(0);
    expect(result.report.unpaired[0].reason).toBe('NO_PHONE');
    // 没有候选手机号时不查员工表
    expect(ctx.employee.findMany).not.toHaveBeenCalled();
  });

  it('person_ext_id 唯一命中且员工未被占用：自动配对（无需手机号）', async () => {
    ctx.storeStaff.findMany
      .mockResolvedValueOnce([{ id: 'st1', name: '甲', phone: null, personExtId: 701 }])
      .mockResolvedValueOnce([
        {
          id: 'st1',
          name: '甲',
          phone: null,
          personExtId: 701,
          storeId: 's1',
          employeeId: 'e1',
        },
      ]);
    ctx.employee.findMany
      .mockResolvedValueOnce([{ id: 'e1', personExtId: 701, _count: { storeStaffs: 0 } }])
      .mockResolvedValueOnce([{ id: 'e1', phone: null, personExtId: 701 }]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).toHaveBeenCalledWith({
      where: { id: 'st1', employeeId: null },
      data: { employeeId: 'e1' },
    });
    expect(result.paired).toBe(1);
    expect(result.report.pairedTotal).toBe(1);
  });

  it('person_ext_id 命中但该员工已被其他 StoreStaff 占用：跳过不覆盖，报表标 EMPLOYEE_OCCUPIED', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      { id: 'st1', name: '甲', phone: null, personExtId: 701, storeId: 's1', employeeId: null },
    ]);
    ctx.employee.findMany.mockResolvedValue([
      { id: 'e1', personExtId: 701, _count: { storeStaffs: 1 } },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(result.paired).toBe(0);
    expect(result.report.unpaired[0].reason).toBe('EMPLOYEE_OCCUPIED');
  });

  it('person_ext_id 命中多个员工：歧义跳过，报表标 AMBIGUOUS_PERSON', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      { id: 'st1', name: '甲', phone: null, personExtId: 701, storeId: 's1', employeeId: null },
    ]);
    ctx.employee.findMany.mockResolvedValue([
      { id: 'e1', personExtId: 701, _count: { storeStaffs: 0 } },
      { id: 'e2', personExtId: 701, _count: { storeStaffs: 0 } },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(result.report.unpaired[0].reason).toBe('AMBIGUOUS_PERSON');
  });

  it('personExtId 与手机号同时可命中不同员工：personExtId 优先（主数据键优先）', async () => {
    ctx.storeStaff.findMany
      .mockResolvedValueOnce([{ id: 'st1', name: '甲', phone: '13800000001', personExtId: 701 }])
      .mockResolvedValueOnce([
        {
          id: 'st1',
          name: '甲',
          phone: '13800000001',
          personExtId: 701,
          storeId: 's1',
          employeeId: 'e_person',
        },
      ]);
    ctx.employee.findMany
      .mockResolvedValueOnce([
        { id: 'e_phone', phone: '13800000001', _count: { storeStaffs: 0 } },
        { id: 'e_person', personExtId: 701, _count: { storeStaffs: 0 } },
      ])
      .mockResolvedValueOnce([]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).toHaveBeenCalledWith({
      where: { id: 'st1', employeeId: null },
      data: { employeeId: 'e_person' },
    });
    expect(result.paired).toBe(1);
  });

  it('wecom_userid 唯一命中且员工未被占用：自动配对（无需手机号/personExtId）', async () => {
    ctx.storeStaff.findMany
      .mockResolvedValueOnce([
        { id: 'st1', name: '甲', phone: null, personExtId: null, wecomUserid: 'zhangxl' },
      ])
      .mockResolvedValueOnce([
        {
          id: 'st1',
          name: '甲',
          phone: null,
          personExtId: null,
          wecomUserid: 'zhangxl',
          storeId: 's1',
          employeeId: 'e1',
        },
      ]);
    ctx.employee.findMany.mockResolvedValue([
      { id: 'e1', wecomUserid: 'zhangxl', _count: { storeStaffs: 0 } },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).toHaveBeenCalledWith({
      where: { id: 'st1', employeeId: null },
      data: { employeeId: 'e1' },
    });
    expect(result.paired).toBe(1);
  });

  it('wecom_userid 命中但员工已被其他 StoreStaff 占用：跳过，报表标 EMPLOYEE_OCCUPIED', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      {
        id: 'st1',
        name: '甲',
        phone: null,
        personExtId: null,
        wecomUserid: 'zhangxl',
        storeId: 's1',
        employeeId: null,
      },
    ]);
    ctx.employee.findMany.mockResolvedValue([
      { id: 'e1', wecomUserid: 'zhangxl', _count: { storeStaffs: 1 } },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(result.paired).toBe(0);
    expect(result.report.unpaired[0].reason).toBe('EMPLOYEE_OCCUPIED');
  });

  it('personExtId 与 wecomUserid 可命中不同员工：personExtId 优先', async () => {
    ctx.storeStaff.findMany
      .mockResolvedValueOnce([
        { id: 'st1', name: '甲', phone: null, personExtId: 701, wecomUserid: 'zhangxl' },
      ])
      .mockResolvedValueOnce([]);
    ctx.employee.findMany.mockResolvedValueOnce([
      { id: 'e_person', personExtId: 701, _count: { storeStaffs: 0 } },
      { id: 'e_wecom', wecomUserid: 'zhangxl', _count: { storeStaffs: 0 } },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).toHaveBeenCalledWith({
      where: { id: 'st1', employeeId: null },
      data: { employeeId: 'e_person' },
    });
    expect(result.paired).toBe(1);
  });

  it('personExtId 多命中（歧义）：不猜、即使 wecomUserid 可命中也不配对，报表标 AMBIGUOUS_PERSON', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      {
        id: 'st1',
        name: '甲',
        phone: null,
        personExtId: 701,
        wecomUserid: 'zhangxl',
        storeId: 's1',
        employeeId: null,
      },
    ]);
    ctx.employee.findMany.mockResolvedValue([
      { id: 'e1', personExtId: 701, _count: { storeStaffs: 0 } },
      { id: 'e2', personExtId: 701, _count: { storeStaffs: 0 } },
      { id: 'e3', wecomUserid: 'zhangxl', _count: { storeStaffs: 0 } },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(result.paired).toBe(0);
    expect(result.report.unpaired[0].reason).toBe('AMBIGUOUS_PERSON');
  });

  it('多条美容师同 person_ext_id 指向同一空闲员工：仅首条配对，第二条不重复占用', async () => {
    ctx.storeStaff.findMany
      .mockResolvedValueOnce([
        { id: 'st1', name: '甲', phone: null, personExtId: 701 },
        { id: 'st2', name: '乙', phone: null, personExtId: 701 },
      ])
      .mockResolvedValueOnce([]);
    ctx.employee.findMany.mockResolvedValue([
      { id: 'e1', personExtId: 701, _count: { storeStaffs: 0 } },
    ]);

    const result = await ctx.service.autoPair();

    expect(ctx.storeStaff.updateMany).toHaveBeenCalledTimes(1);
    expect(ctx.storeStaff.updateMany).toHaveBeenCalledWith({
      where: { id: 'st1', employeeId: null },
      data: { employeeId: 'e1' },
    });
    expect(result.paired).toBe(1);
  });
});

describe('ChannelPairingService 管理端配对列表', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('已配对按手机号是否一致推断命中方式，未配对带门店名与原因', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      {
        id: 'st1',
        name: '甲',
        phone: '13800000001',
        storeId: 's1',
        employeeId: 'e1',
        store: { name: '门店一' },
        employee: { id: 'e1', name: '员工甲', wecomUserid: 'wx1', phone: '13800000001' },
      },
      {
        id: 'st2',
        name: '乙',
        phone: '13800000002',
        storeId: 's1',
        employeeId: 'e2',
        store: { name: '门店一' },
        employee: { id: 'e2', name: '员工乙', wecomUserid: 'wx2', phone: '13900000000' },
      },
      {
        id: 'st3',
        name: '丙',
        phone: null,
        storeId: 's1',
        employeeId: null,
        store: { name: '门店一' },
        employee: null,
      },
    ]);

    const result = await ctx.service.getPairingList();

    expect(result.staffTotal).toBe(3);
    expect(result.pairedTotal).toBe(2);
    expect(result.unpairedTotal).toBe(1);
    expect(result.paired[0].matchType).toBe('AUTO_PHONE');
    expect(result.paired[1].matchType).toBe('MANUAL');
    expect(result.unpaired[0]).toMatchObject({
      id: 'st3',
      storeName: '门店一',
      reason: 'NO_PHONE',
    });
  });

  it('手机号不一致但 StaffAccount 有同 wecomUserid + expert extId 匹配 → AUTO_WECOM_LOGIN', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      {
        id: 'st1',
        name: '甲',
        phone: '13800000001',
        storeId: 's1',
        externalId: 301,
        employeeId: 'e1',
        store: { name: '门店一' },
        employee: { id: 'e1', name: '员工甲', wecomUserid: 'zhangxl', phone: '13900000000' },
      },
      {
        id: 'st2',
        name: '乙',
        phone: null,
        storeId: 's1',
        externalId: 302,
        employeeId: 'e2',
        store: { name: '门店一' },
        employee: { id: 'e2', name: '员工乙', wecomUserid: 'lisi', phone: null },
      },
    ]);
    ctx.staffAccount.findMany.mockResolvedValue([
      { wecomUserid: 'zhangxl', identities: [{ type: 'expert', extId: 301 }] },
      // wecomUserid 相同但 expert extId 对不上（别的美容师）→ 不误判
      { wecomUserid: 'lisi', identities: [{ type: 'expert', extId: 999 }] },
    ]);

    const result = await ctx.service.getPairingList();

    expect(ctx.staffAccount.findMany).toHaveBeenCalledWith({
      where: { wecomUserid: { in: ['zhangxl', 'lisi'] } },
      select: { wecomUserid: true, identities: true },
    });
    expect(result.paired[0].matchType).toBe('AUTO_WECOM_LOGIN');
    expect(result.paired[1].matchType).toBe('MANUAL');
  });

  it('手机号不一致但 personExtId 一致 → AUTO_PERSON', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      {
        id: 'st1',
        name: '甲',
        phone: null,
        personExtId: 701,
        storeId: 's1',
        externalId: 301,
        employeeId: 'e1',
        store: { name: '门店一' },
        employee: {
          id: 'e1',
          name: '员工甲',
          wecomUserid: 'zhangxl',
          phone: '13900000000',
          personExtId: 701,
        },
      },
    ]);

    const result = await ctx.service.getPairingList();

    expect(result.paired[0].matchType).toBe('AUTO_PERSON');
  });

  it('手机号/personExtId 不一致但 wecomUserid 一致 → AUTO_WECOM_ID', async () => {
    ctx.storeStaff.findMany.mockResolvedValue([
      {
        id: 'st1',
        name: '甲',
        phone: null,
        personExtId: null,
        wecomUserid: 'zhangxl',
        storeId: 's1',
        externalId: 301,
        employeeId: 'e1',
        store: { name: '门店一' },
        employee: {
          id: 'e1',
          name: '员工甲',
          wecomUserid: 'zhangxl',
          phone: '13900000000',
          personExtId: null,
        },
      },
    ]);

    const result = await ctx.service.getPairingList();

    expect(result.paired[0].matchType).toBe('AUTO_WECOM_ID');
  });
});

describe('ChannelPairingService 手工指认 / 手机号维护', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  it('指认成功：写 employeeId', async () => {
    ctx.storeStaff.findUnique.mockResolvedValue({ id: 'st1', isActive: true });
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1', isActive: true });

    await ctx.service.assign('st1', 'e1');

    expect(ctx.storeStaff.update).toHaveBeenCalledWith({
      where: { id: 'st1' },
      data: { employeeId: 'e1' },
      select: { id: true, name: true, employeeId: true },
    });
  });

  it('美容师停用：拒绝指认', async () => {
    ctx.storeStaff.findUnique.mockResolvedValue({ id: 'st1', isActive: false });

    await expect(ctx.service.assign('st1', 'e1')).rejects.toMatchObject({
      errorCode: 'CHANNEL_PAIRING_STAFF_NOT_FOUND',
    });
    expect(ctx.storeStaff.update).not.toHaveBeenCalled();
  });

  it('员工不存在：拒绝指认', async () => {
    ctx.storeStaff.findUnique.mockResolvedValue({ id: 'st1', isActive: true });
    ctx.employee.findUnique.mockResolvedValue(null);

    await expect(ctx.service.assign('st1', 'e1')).rejects.toMatchObject({
      errorCode: 'CHANNEL_PAIRING_EMPLOYEE_NOT_FOUND',
    });
  });

  it('手机号维护：空串归一为 null', async () => {
    ctx.employee.findUnique.mockResolvedValue({ id: 'e1' });

    await ctx.service.setEmployeePhone('e1', '');

    expect(ctx.employee.update).toHaveBeenCalledWith({
      where: { id: 'e1' },
      data: { phone: null },
      select: { id: true, name: true, wecomUserid: true, phone: true },
    });
  });
});
