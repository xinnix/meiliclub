import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { StaffPointsController } from './staff-points.controller';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 员工积分端点行为测试（D5-A/D5-B）：路由即权限——入参无身份键，
 * 服务端只按会话 identities 收口（查他人 extId 无入口）；
 * ledger 分页 zod strict（未声明字段拒绝 → 400）；
 * redeem 入参 strict（地址/礼品字段收口），staffExtId 由会话注入。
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
    redeemGift: vi.fn(async () => ({ id: 'o1', walletType: 'STAFF', staffExtId: 12 })),
  };
  const giftService: any = {
    listActive: vi.fn(async () => [{ id: 'g1', name: '试用装', pointsPrice: 10 }]),
    listRedeemOrdersForStaff: vi.fn(async () => ({ data: [], total: 0 })),
  };
  return { controller: new StaffPointsController(points, giftService), points, giftService };
}

const staff: StaffIdentity = {
  accountId: 'acct_shadow',
  staffExtId: 12,
  scope: 'STORE',
  dealerId: 88,
  name: '张小丽',
  identities: ['expert'],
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

  // ─── D5-B 员工钱包兑换 ───────────────────────────────────────────

  it('GET /points/gifts：目录复用顾客 gift 列表', async () => {
    const { controller, giftService } = setup();
    const out = await controller.gifts({ category: 'skincare' });
    expect(out[0].id).toBe('g1');
    expect(giftService.listActive).toHaveBeenCalledWith({ category: 'skincare' });
  });

  it('POST /points/redeem：strict 入参透传，staffExtId 取自会话', async () => {
    const { controller, points } = setup();
    const body = {
      giftId: 'g1',
      address: {
        receiver: '张小丽',
        phone: '13800001234',
        province: '广东省',
        city: '深圳市',
        district: '南山区',
        detail: '科技园 1 栋',
      },
    };
    await controller.redeem(staff, body);
    expect(points.redeemGift).toHaveBeenCalledWith(staff, body);
  });

  it('POST /points/redeem：未声明字段（staffExtId 注入越权）拒绝 → 400', () => {
    const { controller, points } = setup();
    expect(() =>
      controller.redeem(staff, {
        giftId: 'g1',
        staffExtId: 999,
        address: {
          receiver: '张小丽',
          phone: '13800001234',
          province: '广东省',
          city: '深圳市',
          detail: '科技园 1 栋',
        },
      } as unknown as Record<string, unknown>),
    ).toThrow(BadRequestException);
    expect(points.redeemGift).not.toHaveBeenCalled();
  });

  it('POST /points/redeem：地址缺字段拒绝 → 400', () => {
    const { controller, points } = setup();
    expect(() =>
      controller.redeem(staff, {
        giftId: 'g1',
        address: { receiver: '张小丽', phone: '13800001234' },
      } as unknown as Record<string, unknown>),
    ).toThrow(BadRequestException);
    expect(points.redeemGift).not.toHaveBeenCalled();
  });

  it('GET /points/redeem-orders：按会话 staffExtId 查本人员工单', async () => {
    const { controller, giftService } = setup();
    await controller.redeemOrders(staff, { page: '1', limit: '10' });
    expect(giftService.listRedeemOrdersForStaff).toHaveBeenCalledWith(12, {
      page: '1',
      limit: '10',
    });
  });
});
