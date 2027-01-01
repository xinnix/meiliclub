import { describe, expect, it, vi } from 'vitest';
import { ProfitSharingNotifyService } from './profit-sharing-notify.service';

type AccountRow = {
  id: string;
  wecomUserid: string | null;
  scope: string;
  roles: unknown;
};

function ledger(overrides: Record<string, any> = {}): any {
  return {
    id: 'l1',
    orderId: 'o1',
    orderNo: 'WS20261223AAA',
    dealerExternalId: 201,
    storeExternalId: 101,
    dealerAmountFen: 2000,
    storeAmountFen: 500,
    beauticianExternalId: null,
    beauticianAmountFen: 0,
    status: 'PENDING',
    ...overrides,
  };
}

function buildService(
  opts: {
    dealerAccounts?: AccountRow[];
    storeAccounts?: AccountRow[];
    expertAccounts?: AccountRow[];
    storeStaffEmployee?: { id: string; wecomUserid: string | null } | null;
    storeStaffError?: Error;
    findManyError?: Error;
    settings?: Record<string, string>;
  } = {},
) {
  const findMany = vi.fn(async (args: any) => {
    if (opts.findManyError) throw opts.findManyError;
    if (args.where.OR) return opts.expertAccounts ?? [];
    return args.where.isStore ? (opts.storeAccounts ?? []) : (opts.dealerAccounts ?? []);
  });
  const storeStaffFindUnique = vi.fn(async () => {
    if (opts.storeStaffError) throw opts.storeStaffError;
    if (opts.storeStaffEmployee === undefined) return null;
    if (opts.storeStaffEmployee === null) return null;
    return { employee: opts.storeStaffEmployee };
  });
  const prisma = { staffAccount: { findMany }, storeStaff: { findUnique: storeStaffFindUnique } };
  const settings = { get: vi.fn((k: string) => opts.settings?.[k]) };
  const dispatch = vi.fn(async (_input: any) => ({ id: 'n1' }));
  const service = new ProfitSharingNotifyService(
    prisma as any,
    settings as any,
    { dispatch } as any,
  );
  return { service, prisma, findMany, storeStaffFindUnique, settings, dispatch };
}

describe('ProfitSharingNotifyService.notifyLedgerRecorded', () => {
  it('经销商接收人：roles 机器键/中文标签/scope=DEALER 命中，其余剔除', async () => {
    const { service, findMany, dispatch } = buildService({
      dealerAccounts: [
        { id: 'd1', wecomUserid: 'w1', scope: 'SELF', roles: ['dealer_op'] },
        { id: 'd2', wecomUserid: 'w2', scope: 'SELF', roles: ['经销商负责人'] },
        { id: 'd3', wecomUserid: 'w3', scope: 'DEALER', roles: [] },
        { id: 'd4', wecomUserid: 'w4', scope: 'STORE', roles: ['store_manager'] },
      ],
    });

    await service.notifyLedgerRecorded(ledger({ storeExternalId: null, storeAmountFen: 0 }));

    expect(findMany).toHaveBeenCalledWith({
      where: { dealerId: 201, isStore: false, isActive: true },
      select: { id: true, wecomUserid: true, scope: true, roles: true },
    });
    expect(dispatch.mock.calls.map((c: any) => c[0].recipientId)).toEqual(['d1', 'd2', 'd3']);
  });

  it('经销商兜底：按角色筛不到但存在 scope=DEALER 活跃账号时按 scope 取', async () => {
    const { service, dispatch } = buildService({
      dealerAccounts: [
        { id: 'd1', wecomUserid: 'w1', scope: 'STORE', roles: ['store_manager'] },
        { id: 'd2', wecomUserid: 'w2', scope: 'DEALER', roles: ['脏数据标签'] },
      ],
    });

    await service.notifyLedgerRecorded(ledger({ storeExternalId: null, storeAmountFen: 0 }));

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][0].recipientId).toBe('d2');
  });

  it('门店接收人：仅 scope=STORE 且 roles 命中店长口径', async () => {
    const { service, findMany, dispatch } = buildService({
      storeAccounts: [
        { id: 's1', wecomUserid: 'w1', scope: 'STORE', roles: ['store_manager'] },
        { id: 's2', wecomUserid: 'w2', scope: 'STORE', roles: ['门店店长'] },
        { id: 's3', wecomUserid: 'w3', scope: 'SELF', roles: ['store_manager'] },
        { id: 's4', wecomUserid: 'w4', scope: 'STORE', roles: [] },
      ],
    });

    await service.notifyLedgerRecorded(ledger({ dealerExternalId: null, dealerAmountFen: 0 }));

    expect(findMany).toHaveBeenCalledWith({
      where: { dealerId: 101, isStore: true, isActive: true },
      select: { id: true, wecomUserid: true, scope: true, roles: true },
    });
    expect(dispatch.mock.calls.map((c: any) => c[0].recipientId)).toEqual(['s1', 's2']);
  });

  it('门店兜底：roles 筛不到时回退该门店下 scope=STORE 的活跃账号', async () => {
    const { service, dispatch } = buildService({
      storeAccounts: [
        { id: 's1', wecomUserid: 'w1', scope: 'STORE', roles: ['脏数据标签'] },
        { id: 's2', wecomUserid: null, scope: 'STORE', roles: [] },
        { id: 's3', wecomUserid: 'w3', scope: 'SELF', roles: ['门店店长'] },
      ],
    });

    await service.notifyLedgerRecorded(ledger({ dealerExternalId: null, dealerAmountFen: 0 }));

    expect(dispatch.mock.calls.map((c: any) => c[0].recipientId)).toEqual(['s1', 's2']);
  });

  it('金额为 0 或外键为空不查不通知', async () => {
    const { service, findMany, dispatch } = buildService({
      dealerAccounts: [{ id: 'd1', wecomUserid: 'w1', scope: 'DEALER', roles: [] }],
      storeAccounts: [{ id: 's1', wecomUserid: 'w2', scope: 'STORE', roles: ['store_manager'] }],
    });

    await service.notifyLedgerRecorded(ledger({ dealerAmountFen: 0, storeAmountFen: 0 }));
    expect(findMany).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();

    await service.notifyLedgerRecorded(
      ledger({
        dealerExternalId: null,
        storeExternalId: null,
        dealerAmountFen: 100,
        storeAmountFen: 100,
      }),
    );
    expect(findMany).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('派发参数完整：bizType/payload/dedupeKey/缺 wecomUserid 落 SKIPPED', async () => {
    const { service, dispatch } = buildService({
      settings: { NOTIFY_STAFF_MINIAPP_APPID: 'wx_staff' },
      dealerAccounts: [{ id: 'd1', wecomUserid: null, scope: 'DEALER', roles: ['dealer_op'] }],
      storeAccounts: [{ id: 's1', wecomUserid: 'w1', scope: 'STORE', roles: ['store_manager'] }],
    });

    await service.notifyLedgerRecorded(ledger());

    expect(dispatch).toHaveBeenCalledTimes(2);
    const dealerCall = dispatch.mock.calls.find((c: any) => c[0].recipientId === 'd1')![0];
    expect(dealerCall).toEqual({
      bizType: 'STAFF.PROFIT_SHARING_RECORDED',
      recipientType: 'STAFF',
      recipientId: 'd1',
      wecomUserid: null,
      title: '分账已记账',
      body: '订单 WS20261223AAA 分账已记账，您分得 ¥20.00（经销商 · 待结算）',
      linkAppid: 'wx_staff',
      linkPage: 'pages/settlement/detail?id=l1&as=DEALER',
      payload: {
        ledgerId: 'l1',
        orderId: 'o1',
        role: 'DEALER',
        accountId: 'd1',
        amountFen: 2000,
      },
      dedupeKey: 'STAFF.PROFIT_SHARING_RECORDED:l1:DEALER:d1',
      skipReason: 'SKIPPED_NO_WECOM_USERID',
    });

    const storeCall = dispatch.mock.calls.find((c: any) => c[0].recipientId === 's1')![0];
    expect(storeCall.wecomUserid).toBe('w1');
    expect(storeCall.skipReason).toBeNull();
    expect(storeCall.body).toBe('订单 WS20261223AAA 分账已记账，您分得 ¥5.00（门店 · 待结算）');
    expect(storeCall.dedupeKey).toBe('STAFF.PROFIT_SHARING_RECORDED:l1:STORE:s1');
    expect(storeCall.payload).toMatchObject({ role: 'STORE', amountFen: 500 });
  });

  it('美容师接收人：优先 StoreStaff → Employee.wecomUserid，文案角色=美容师', async () => {
    const { service, storeStaffFindUnique, findMany, dispatch } = buildService({
      storeStaffEmployee: { id: 'e1', wecomUserid: 'weic1' },
    });

    await service.notifyLedgerRecorded(
      ledger({
        dealerExternalId: null,
        dealerAmountFen: 0,
        storeExternalId: null,
        storeAmountFen: 0,
        beauticianExternalId: 301,
        beauticianAmountFen: 300,
      }),
    );

    expect(storeStaffFindUnique).toHaveBeenCalledWith({
      where: { externalId: 301 },
      select: { employee: { select: { id: true, wecomUserid: true } } },
    });
    expect(findMany).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledTimes(1);
    const call = dispatch.mock.calls[0][0];
    expect(call).toMatchObject({
      recipientId: 'e1',
      wecomUserid: 'weic1',
      body: '订单 WS20261223AAA 分账已记账，您分得 ¥3.00（美容师 · 待结算）',
      payload: { role: 'BEAUTICIAN', amountFen: 300, accountId: 'e1' },
      dedupeKey: 'STAFF.PROFIT_SHARING_RECORDED:l1:BEAUTICIAN:e1',
      skipReason: null,
    });
  });

  it('美容师兜底：员工缺 wecomUserid → StaffAccount（identities expert extId 双域）优先带 wecomUserid', async () => {
    const { service, findMany, dispatch } = buildService({
      storeStaffEmployee: { id: 'e1', wecomUserid: null },
      expertAccounts: [
        { id: 'a1', wecomUserid: null, scope: 'SELF', roles: [] },
        { id: 'a2', wecomUserid: 'w2', scope: 'SELF', roles: ['expert'] },
      ],
    });

    await service.notifyLedgerRecorded(
      ledger({
        dealerExternalId: null,
        dealerAmountFen: 0,
        storeExternalId: null,
        storeAmountFen: 0,
        beauticianExternalId: 301,
        beauticianAmountFen: 300,
      }),
    );

    expect(findMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
        OR: [
          { staffExtId: 301 },
          { identities: { array_contains: { type: 'expert', extId: 301 } } },
        ],
      },
      select: { id: true, wecomUserid: true, scope: true, roles: true },
    });
    expect(dispatch.mock.calls.map((c: any) => c[0].recipientId)).toEqual(['a2']);
  });

  it('美容师兜底：StoreStaff 未配对或查询异常 → StaffAccount 仍可派发', async () => {
    const { service, dispatch } = buildService({
      storeStaffError: new Error('storeStaff query boom'),
      expertAccounts: [{ id: 'a1', wecomUserid: 'w1', scope: 'SELF', roles: [] }],
    });

    await service.notifyLedgerRecorded(
      ledger({
        dealerExternalId: null,
        dealerAmountFen: 0,
        storeExternalId: null,
        storeAmountFen: 0,
        beauticianExternalId: 301,
        beauticianAmountFen: 300,
      }),
    );

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][0]).toMatchObject({
      recipientId: 'a1',
      wecomUserid: 'w1',
      payload: { role: 'BEAUTICIAN', amountFen: 300 },
    });
  });

  it('美容师：① 有员工缺 wecomUserid 且 ② 无账号 → 保留 ① 记录 SKIPPED 便于排查', async () => {
    const { service, dispatch } = buildService({
      storeStaffEmployee: { id: 'e1', wecomUserid: null },
      expertAccounts: [],
    });

    await service.notifyLedgerRecorded(
      ledger({
        dealerExternalId: null,
        dealerAmountFen: 0,
        storeExternalId: null,
        storeAmountFen: 0,
        beauticianExternalId: 301,
        beauticianAmountFen: 300,
      }),
    );

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][0]).toMatchObject({
      recipientId: 'e1',
      wecomUserid: null,
      skipReason: 'SKIPPED_NO_WECOM_USERID',
    });
  });

  it('美容师外键为空或金额 0 不查不通知', async () => {
    const { service, storeStaffFindUnique, findMany, dispatch } = buildService({
      storeStaffEmployee: { id: 'e1', wecomUserid: 'w1' },
    });
    await service.notifyLedgerRecorded(
      ledger({
        dealerExternalId: null,
        dealerAmountFen: 0,
        storeExternalId: null,
        storeAmountFen: 0,
        beauticianExternalId: null,
        beauticianAmountFen: 300,
      }),
    );
    await service.notifyLedgerRecorded(
      ledger({
        dealerExternalId: null,
        dealerAmountFen: 0,
        storeExternalId: null,
        storeAmountFen: 0,
        beauticianExternalId: 301,
        beauticianAmountFen: 0,
      }),
    );
    expect(storeStaffFindUnique).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('接收人为空：按角色各落一条 SKIPPED 记录（SKIPPED_NO_RECIPIENT），不抛错', async () => {
    const { service, dispatch } = buildService({ dealerAccounts: [], storeAccounts: [] });
    await expect(service.notifyLedgerRecorded(ledger())).resolves.toBeUndefined();
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.calls[0][0]).toMatchObject({
      bizType: 'STAFF.PROFIT_SHARING_RECORDED',
      recipientType: 'STAFF',
      recipientId: 'no-recipient:DEALER',
      wecomUserid: null,
      title: '分账已记账',
      body: '订单 WS20261223AAA 分账已记账，您分得 ¥20.00（经销商 · 待结算）',
      linkPage: 'pages/settlement/detail?id=l1&as=DEALER',
      payload: {
        ledgerId: 'l1',
        orderId: 'o1',
        role: 'DEALER',
        accountId: null,
        amountFen: 2000,
      },
      dedupeKey: 'STAFF.PROFIT_SHARING_RECORDED:l1:DEALER:no-recipient',
      skipReason: 'SKIPPED_NO_RECIPIENT',
    });
    expect(dispatch.mock.calls[1][0]).toMatchObject({
      recipientId: 'no-recipient:STORE',
      payload: { role: 'STORE', accountId: null, amountFen: 500 },
      dedupeKey: 'STAFF.PROFIT_SHARING_RECORDED:l1:STORE:no-recipient',
      skipReason: 'SKIPPED_NO_RECIPIENT',
    });
  });

  it('同一账号同时命中 STORE 与 BEAUTICIAN：dedupeKey 含角色不互相去重', async () => {
    const { service, dispatch } = buildService({
      storeAccounts: [{ id: 'same1', wecomUserid: 'w1', scope: 'STORE', roles: ['store_manager'] }],
      storeStaffEmployee: { id: 'same1', wecomUserid: 'w1' },
    });

    await service.notifyLedgerRecorded(
      ledger({
        dealerExternalId: null,
        dealerAmountFen: 0,
        beauticianExternalId: 301,
        beauticianAmountFen: 300,
      }),
    );

    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.calls.map((c: any) => c[0].dedupeKey)).toEqual([
      'STAFF.PROFIT_SHARING_RECORDED:l1:STORE:same1',
      'STAFF.PROFIT_SHARING_RECORDED:l1:BEAUTICIAN:same1',
    ]);
    expect(dispatch.mock.calls.map((c: any) => c[0].payload.role)).toEqual(['STORE', 'BEAUTICIAN']);
  });

  it('同角色同一企微只发一条（保留第一个 recipient），缺企微账号仍逐条落 SKIPPED', async () => {
    const { service, dispatch } = buildService({
      dealerAccounts: [
        { id: 'd1', wecomUserid: 'w_same', scope: 'DEALER', roles: ['dealer_op'] },
        { id: 'd2', wecomUserid: 'w_same', scope: 'DEALER', roles: ['经销商负责人'] },
        { id: 'd3', wecomUserid: null, scope: 'DEALER', roles: ['dealer_op'] },
      ],
    });

    await service.notifyLedgerRecorded(ledger({ storeExternalId: null, storeAmountFen: 0 }));

    expect(dispatch.mock.calls.map((c: any) => c[0].recipientId)).toEqual(['d1', 'd3']);
    expect(dispatch.mock.calls[0][0]).toMatchObject({
      recipientId: 'd1',
      wecomUserid: 'w_same',
      linkPage: 'pages/settlement/detail?id=l1&as=DEALER',
      skipReason: null,
    });
    expect(dispatch.mock.calls[1][0]).toMatchObject({
      recipientId: 'd3',
      wecomUserid: null,
      skipReason: 'SKIPPED_NO_WECOM_USERID',
    });
  });

  it('不同角色同一企微不去重（各发各的），同角色不同企微各发', async () => {
    const { service, dispatch } = buildService({
      dealerAccounts: [
        { id: 'd1', wecomUserid: 'w1', scope: 'DEALER', roles: ['dealer_op'] },
        { id: 'd2', wecomUserid: 'w2', scope: 'DEALER', roles: ['dealer_op'] },
      ],
      storeAccounts: [{ id: 's1', wecomUserid: 'w1', scope: 'STORE', roles: ['store_manager'] }],
    });

    await service.notifyLedgerRecorded(ledger());

    expect(dispatch.mock.calls.map((c: any) => c[0].recipientId)).toEqual(['d1', 'd2', 's1']);
    expect(dispatch.mock.calls.map((c: any) => c[0].linkPage)).toEqual([
      'pages/settlement/detail?id=l1&as=DEALER',
      'pages/settlement/detail?id=l1&as=DEALER',
      'pages/settlement/detail?id=l1&as=STORE',
    ]);
  });

  it('查询/派发异常全量吞掉，不抛出', async () => {
    const { service } = buildService({ findManyError: new Error('db down') });
    await expect(service.notifyLedgerRecorded(ledger())).resolves.toBeUndefined();

    const { service: service2, dispatch } = buildService({
      dealerAccounts: [{ id: 'd1', wecomUserid: 'w1', scope: 'DEALER', roles: [] }],
    });
    dispatch.mockRejectedValue(new Error('dispatch boom'));
    await expect(service2.notifyLedgerRecorded(ledger())).resolves.toBeUndefined();
  });
});
