import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelPairingService } from './channel-pairing.service';

/** 美容师 ↔ 企微成员手机号配对：命中写入、未命中/歧义进报表、不覆盖人工指认 */
function createCtx() {
  const storeStaff = {
    findMany: vi.fn(async () => [] as any[]),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const employee = { findMany: vi.fn(async () => [] as any[]) };
  const prisma: any = { storeStaff, employee };
  return { service: new ChannelPairingService(prisma), storeStaff, employee };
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
    expect(result.report.unpaired[0].reason).toBe('NO_PHONE');
    // 没有候选手机号时不查员工表
    expect(ctx.employee.findMany).not.toHaveBeenCalled();
  });
});
