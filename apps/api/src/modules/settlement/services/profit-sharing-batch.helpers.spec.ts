import { describe, expect, it, vi } from 'vitest';
import { attachLedgerBeneficiaryNames } from './profit-sharing-batch.helpers';

function makePrisma(overrides: Record<string, any> = {}) {
  return {
    dealer: { findMany: vi.fn(async () => []) },
    store: { findMany: vi.fn(async () => []) },
    storeStaff: { findMany: vi.fn(async () => []) },
    staffAccount: { findMany: vi.fn(async () => []) },
    ...overrides,
  } as any;
}

describe('attachLedgerBeneficiaryNames', () => {
  it('空列表不查库直接返回空数组', async () => {
    const prisma = makePrisma();
    expect(await attachLedgerBeneficiaryNames(prisma, [])).toEqual([]);
    expect(prisma.dealer.findMany).not.toHaveBeenCalled();
  });

  it('批量解析经销商/门店/美容师名称（外部 ID 主口径 + 本地 ID 回退），并按集合去重查询', async () => {
    const prisma = makePrisma({
      dealer: {
        findMany: vi.fn(async () => [{ id: 'd-local', externalId: 201, name: '华东经销商' }]),
      },
      store: {
        findMany: vi.fn(async () => [{ id: 's-local', externalId: 101, name: '滨江店' }]),
      },
      storeStaff: {
        findMany: vi.fn(async () => [{ externalId: 301, name: '美容师小美' }]),
      },
    });
    const ledgers = [
      {
        id: 'l1',
        dealerId: null,
        dealerExternalId: 201,
        storeId: null,
        storeExternalId: 101,
        beauticianExternalId: 301,
      },
      {
        id: 'l2',
        dealerId: 'd-local',
        dealerExternalId: 201,
        storeId: 's-local',
        storeExternalId: 101,
        beauticianExternalId: 301,
      },
    ];

    const res = await attachLedgerBeneficiaryNames(prisma, ledgers);

    expect(res[0]).toMatchObject({
      id: 'l1',
      dealerName: '华东经销商',
      storeName: '滨江店',
      beauticianName: '美容师小美',
    });
    expect(res[1]).toMatchObject({
      id: 'l2',
      dealerName: '华东经销商',
      storeName: '滨江店',
      beauticianName: '美容师小美',
    });
    // 两条流水的 ID 去重后一次性查询
    expect(prisma.dealer.findMany).toHaveBeenCalledTimes(1);
    const dealerWhere = prisma.dealer.findMany.mock.calls[0][0].where;
    expect(dealerWhere.OR).toEqual(
      expect.arrayContaining([{ id: { in: ['d-local'] } }, { externalId: { in: [201] } }]),
    );
    expect(prisma.store.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.storeStaff.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { externalId: { in: [301] } } }),
    );
    // storeStaff 已命中，不再查 staffAccount
    expect(prisma.staffAccount.findMany).not.toHaveBeenCalled();
  });

  it('美容师 StoreStaff 缺失时回落 StaffAccount（staffExtId / identities expert 双口径）', async () => {
    const prisma = makePrisma({
      storeStaff: {
        findMany: vi.fn(async () => [{ externalId: 301, name: '缓存美容师' }]),
      },
      staffAccount: {
        findMany: vi.fn(async () => [
          {
            staffExtId: 401,
            name: '账号美容师A',
            identities: [{ type: 'guide', extId: 999 }],
          },
          {
            staffExtId: 9999,
            name: '账号美容师B',
            identities: [{ type: 'expert', extId: 402 }],
          },
        ]),
      },
    });
    const ledgers = [
      { beauticianExternalId: 301 },
      { beauticianExternalId: 401 },
      { beauticianExternalId: 402 },
    ];

    const res = await attachLedgerBeneficiaryNames(prisma, ledgers);

    expect(res.map((l) => l.beauticianName)).toEqual(['缓存美容师', '账号美容师A', '账号美容师B']);
    // 只对未命中的 401/402 查 StaffAccount
    const where = prisma.staffAccount.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual(
      expect.arrayContaining([
        { staffExtId: { in: [401, 402] } },
        { identities: { array_contains: { type: 'expert', extId: 401 } } },
        { identities: { array_contains: { type: 'expert', extId: 402 } } },
      ]),
    );
  });

  it('主体行缺失/未同步 → 名称统一 null（不回退数字 ID），且无 ID 时不查库', async () => {
    const prisma = makePrisma();
    const res = await attachLedgerBeneficiaryNames(prisma, [
      {
        id: 'l1',
        dealerId: null,
        dealerExternalId: 999,
        storeId: null,
        storeExternalId: 888,
        beauticianExternalId: 777,
      },
      { id: 'l2', dealerId: null, dealerExternalId: null },
    ]);

    expect(res[0]).toMatchObject({
      dealerName: null,
      storeName: null,
      beauticianName: null,
    });
    expect(res[1]).toMatchObject({
      dealerName: null,
      storeName: null,
      beauticianName: null,
    });
  });

  it('测试 mock 缺表时安全返回 null 不抛错', async () => {
    const res = await attachLedgerBeneficiaryNames({} as any, [
      { dealerExternalId: 201, storeExternalId: 101, beauticianExternalId: 301 },
    ]);
    expect(res[0]).toMatchObject({
      dealerName: null,
      storeName: null,
      beauticianName: null,
    });
  });
});
