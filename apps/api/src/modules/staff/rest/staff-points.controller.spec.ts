import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { StaffPointsController } from './staff-points.controller';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 员工积分端点行为测试（D5-A）：路由即权限——入参无身份键，
 * 服务端只按会话 identities 收口（查他人 extId 无入口）；
 * ledger 分页 zod strict（未声明字段拒绝 → 400）。
 */

function setup() {
  const points: any = {
    getSummary: vi.fn(async () => ({
      balance: 20,
      totalEarned: 20,
      hasAccount: true,
      accounts: [
        {
          identityType: 'expert',
          identityExtId: 301,
          name: '王小丽',
          brandId: 1,
          balance: 20,
          totalEarned: 20,
        },
      ],
    })),
    listLedger: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 20 })),
  };
  return { controller: new StaffPointsController(points), points };
}

const staff: StaffIdentity = {
  accountId: 'acct_shadow',
  staffExtId: 12,
  scope: 'STORE',
  dealerId: 88,
  name: '张小丽',
  identities: [],
};

describe('StaffPointsController', () => {
  it('GET /points：会话身份透传服务端（无身份入参）', async () => {
    const { controller, points } = setup();
    const out = await controller.summary(staff);
    expect(out.balance).toBe(20);
    expect(points.getSummary).toHaveBeenCalledWith(staff);
  });

  it('GET /points/ledger：分页参数透传', async () => {
    const { controller, points } = setup();
    await controller.ledger(staff, { page: '2', pageSize: '5' });
    expect(points.listLedger).toHaveBeenCalledWith(staff, { page: 2, pageSize: 5 });
  });

  it('GET /points/ledger：未声明字段（staffExtId 注入越权）拒绝 → 400', async () => {
    const { controller, points } = setup();
    // parseOrBadRequest 在 async 方法体内同步 throw（Nest 统一 400），单测按同步断言
    expect(() =>
      controller.ledger(staff, { staffExtId: '999' } as unknown as Record<string, string>),
    ).toThrow(BadRequestException);
    expect(points.listLedger).not.toHaveBeenCalled();
  });

  it('GET /points/ledger：非法页码拒绝 → 400', () => {
    const { controller, points } = setup();
    expect(() => controller.ledger(staff, { page: '0' })).toThrow(BadRequestException);
    expect(() => controller.ledger(staff, { page: 'abc' })).toThrow(BadRequestException);
    expect(points.listLedger).not.toHaveBeenCalled();
  });
});
