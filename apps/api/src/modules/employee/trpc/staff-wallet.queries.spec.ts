import { describe, expect, it, vi } from 'vitest';
import { NotFoundBusinessException } from '../../../core/exceptions';
import {
  listStaffAccounts,
  listStaffPointsAccounts,
  listStaffPointsLedgers,
} from './staff-wallet.queries';

describe('staff-wallet.queries 只读查询（盲区 2）', () => {
  it('listStaffAccounts 显式剥离 phone 并标注企微绑定状态与排障汇总', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'sa_1',
        staffExtId: 1001,
        adminExtId: 501,
        name: '王店长',
        brandId: 1,
        brandName: '罗丽芬',
        dealerId: 2001,
        dealerName: '滨江旗舰店',
        isStore: true,
        roles: ['STORE_MANAGER'],
        identities: [{ type: 'expert', extId: 8001 }],
        scope: 'STORE',
        isActive: true,
        wecomUserid: 'wang_dz',
        lastSeenAt: new Date('2026-12-22T09:00:00.000Z'),
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-22T09:00:00.000Z'),
      },
      {
        id: 'sa_2',
        staffExtId: 1002,
        adminExtId: 502,
        name: '李美导',
        brandId: 1,
        brandName: '罗丽芬',
        dealerId: 3001,
        dealerName: '华东经销商',
        isStore: false,
        roles: ['GUIDE'],
        identities: [{ type: 'guide', extId: 9001 }],
        scope: 'DEALER',
        isActive: true,
        wecomUserid: null,
        lastSeenAt: new Date('2026-12-20T09:00:00.000Z'),
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-20T09:00:00.000Z'),
      },
    ]);
    const count = vi
      .fn()
      .mockResolvedValueOnce(2) // filtered total
      .mockResolvedValueOnce(10) // totalCount
      .mockResolvedValueOnce(8) // activeCount
      .mockResolvedValueOnce(6) // wecomBoundCount
      .mockResolvedValueOnce(2); // wecomUnboundActiveCount

    const prisma: any = { staffAccount: { findMany, count } };
    const res = await listStaffAccounts(prisma, {
      keyword: '1001',
      scope: 'STORE',
      wecomBound: 'UNBOUND',
      isActive: true,
    });

    // 确认 select 绝不包含 phone
    const selectArg = findMany.mock.calls[0][0].select;
    expect(selectArg.phone).toBeUndefined();

    expect(res.items[0]).toMatchObject({
      staffUserId: 1001,
      wecomBound: true,
      roles: ['STORE_MANAGER'],
    });
    expect(res.items[1]).toMatchObject({
      staffUserId: 1002,
      wecomBound: false,
    });
    expect(res.summary).toEqual({
      totalCount: 10,
      activeCount: 8,
      wecomBoundCount: 6,
      wecomUnboundActiveCount: 2,
    });
  });

  it('listStaffPointsAccounts 批量聚合扣回与兑换统计（无 N+1）', async () => {
    const prisma: any = {
      staffPointsAccount: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'spa_1',
            identityType: 'expert',
            identityExtId: 8001,
            brandId: 1,
            name: '陈美容师',
            balance: -50,
            totalEarned: 300,
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
            updatedAt: new Date('2026-12-22T00:00:00.000Z'),
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
      staffPointsLedger: {
        groupBy: vi.fn().mockResolvedValue([
          { accountId: 'spa_1', type: 'EARN', _sum: { amount: 300 }, _count: { id: 3 } },
          { accountId: 'spa_1', type: 'REVOKE', _sum: { amount: -150 }, _count: { id: 1 } },
          { accountId: 'spa_1', type: 'REDEEM', _sum: { amount: -200 }, _count: { id: 2 } },
        ]),
      },
    };

    const res = await listStaffPointsAccounts(prisma, { negativeOnly: true });
    expect(res.items[0]).toMatchObject({
      id: 'spa_1',
      balance: -50,
      totalEarned: 300,
      totalRevoked: 150,
      totalRedeemed: 200,
      totalDeducted: 350,
      ledgerCount: 6,
    });
  });

  it('listStaffPointsLedgers 账户不存在抛出 NotFound，存在时返回账户和分页流水', async () => {
    const prismaMissing: any = {
      staffPointsAccount: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    await expect(listStaffPointsLedgers(prismaMissing, { accountId: 'nope' })).rejects.toThrow(
      NotFoundBusinessException,
    );

    const prismaOk: any = {
      staffPointsAccount: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'spa_1',
          identityType: 'expert',
          identityExtId: 8001,
          brandId: 1,
          name: '陈美容师',
          balance: 120,
          totalEarned: 300,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-22T00:00:00.000Z'),
        }),
      },
      staffPointsLedger: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'spl_1',
            accountId: 'spa_1',
            type: 'EARN',
            amount: 100,
            balanceAfter: 120,
            credentialId: 'cred_1',
            sourceType: 'CLAIM',
            sourceId: 'src_1',
            createdAt: new Date('2026-12-22T08:00:00.000Z'),
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    };

    const res = await listStaffPointsLedgers(prismaOk, { accountId: 'spa_1', type: 'EARN' });
    expect(res.account.name).toBe('陈美容师');
    expect(res.items).toHaveLength(1);
    expect(res.total).toBe(1);
  });
});
