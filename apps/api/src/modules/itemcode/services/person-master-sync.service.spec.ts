import { describe, expect, it, vi } from 'vitest';
import type { PersonMapItem } from '@meiliclub/shared';
import { PersonMasterSyncService } from './person-master-sync.service';
import { ItemcodeApiError } from './itemcode-client.service';

function makePrisma(overrides: Partial<Record<string, any>> = {}) {
  const storeStaff = {
    findMany: vi.fn(async () => [] as any[]),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const staffAccount = {
    findMany: vi.fn(async () => [] as any[]),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const employee = {
    findMany: vi.fn(async () => [] as any[]),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const systemSetting = {
    upsert: vi.fn(async () => ({})),
  };
  return {
    storeStaff,
    staffAccount,
    employee,
    systemSetting,
    ...overrides,
  } as any;
}

function makeClient(opts: { enabled?: boolean; gaps?: string[]; pages?: any[] } = {}) {
  const {
    enabled = true,
    gaps = [],
    pages = [{ items: [], nextCursor: null, hasMore: false }],
  } = opts;
  let i = 0;
  return {
    client: {
      isEnabled: () => enabled,
      configGaps: () => gaps,
      personMapPage: vi.fn(async () => pages[Math.min(i++, pages.length - 1)]),
    } as any,
  };
}

const ITEM: PersonMapItem = {
  personId: 9001,
  personName: '王小丽',
  phone: '13800000001',
  wecomUserid: 'wangxl',
  expertIds: [301],
  guideIds: [],
  staffIds: [12],
  baseUserIds: [],
  status: '1',
  mergedIntoId: null,
  updatedAt: '2026-12-31 10:00:00',
};

describe('PersonMasterSyncService 未配置/未上线安全跳过', () => {
  it('未启用 → 跳过并返回原因，不调用客户端', async () => {
    const prisma = makePrisma();
    const { client } = makeClient({ enabled: false });
    const svc = new PersonMasterSyncService(prisma, client);
    const outcome = await svc.reconcileFromApi();
    expect(outcome.skippedReason).toContain('未启用');
    expect(client.personMapPage).not.toHaveBeenCalled();
  });

  it('缺配置 → 跳过', async () => {
    const prisma = makePrisma();
    const { client } = makeClient({ gaps: ['ITEMCODE_API_URL'] });
    const outcome = await new PersonMasterSyncService(prisma, client).reconcileFromApi();
    expect(outcome.skippedReason).toContain('缺少配置');
  });

  it('mono 接口 404 → 安全跳过并记日志，不抛异常', async () => {
    const prisma = makePrisma();
    const { client } = makeClient();
    client.personMapPage.mockRejectedValue(new ItemcodeApiError('not found', null, 404));
    const outcome = await new PersonMasterSyncService(prisma, client).reconcileFromApi();
    expect(outcome.skippedReason).toContain('未上线');
    expect(prisma.storeStaff.findMany).not.toHaveBeenCalled();
  });

  it('分页拉取：按 nextCursor 翻页并合并结果', async () => {
    const prisma = makePrisma();
    const { client } = makeClient({
      pages: [
        { items: [ITEM], nextCursor: 'c1', hasMore: true },
        {
          items: [{ ...ITEM, personId: 9002, expertIds: [302], staffIds: [13] }],
          nextCursor: null,
          hasMore: false,
        },
      ],
    });
    const outcome = await new PersonMasterSyncService(prisma, client).reconcileFromApi();
    expect(client.personMapPage).toHaveBeenCalledTimes(2);
    expect(client.personMapPage).toHaveBeenNthCalledWith(1, { limit: 200 });
    expect(client.personMapPage).toHaveBeenNthCalledWith(2, { cursor: 'c1', limit: 200 });
    expect(outcome.pages).toBe(2);
    // 对账成功结果持久化到 SystemSetting 内部键（就绪度/Setup 派生用）
    expect(prisma.systemSetting.upsert).toHaveBeenCalledTimes(1);
    const upsertArg = prisma.systemSetting.upsert.mock.calls[0][0];
    expect(upsertArg.where).toEqual({ key: 'PERSON_MASTER_RECONCILE_STATE' });
    const persisted = JSON.parse(upsertArg.create.value);
    expect(persisted).toMatchObject({ ok: true, pages: 2, scanned: 0, manualCount: 0 });
    expect(typeof persisted.at).toBe('string');
  });
});

describe('PersonMasterSyncService reconcileItems 幂等写入', () => {
  it('三表只补空：storeStaff 补 personExtId(+wecomUserid) / staffAccount 补 personExtId / employee 按 wecomUserid 补', async () => {
    const prisma = makePrisma();
    prisma.storeStaff.findMany.mockResolvedValue([
      { id: 's1', externalId: 301, personExtId: null, wecomUserid: null },
    ]);
    prisma.staffAccount.findMany.mockResolvedValue([
      { id: 'a1', staffExtId: 12, personExtId: null },
    ]);
    prisma.employee.findMany.mockResolvedValue([
      { id: 'e1', wecomUserid: 'wangxl', phone: null, personExtId: null },
    ]);
    const { client } = makeClient();
    const svc = new PersonMasterSyncService(prisma, client);

    const outcome = await svc.reconcileItems([ITEM]);

    expect(prisma.storeStaff.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', personExtId: null },
      data: { personExtId: 9001, wecomUserid: 'wangxl' },
    });
    expect(prisma.staffAccount.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', personExtId: null },
      data: { personExtId: 9001 },
    });
    expect(prisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', personExtId: null },
      data: { personExtId: 9001 },
    });
    expect(outcome.filled).toBe(3);
    expect(outcome.manual).toEqual([]);
  });

  it('已有 personExtId 不覆盖（保留），本地 wecomUserid 已有时也不覆盖', async () => {
    const prisma = makePrisma();
    prisma.storeStaff.findMany.mockResolvedValue([
      { id: 's1', externalId: 301, personExtId: 9001, wecomUserid: 'local-wx' },
    ]);
    prisma.staffAccount.findMany.mockResolvedValue([
      { id: 'a1', staffExtId: 12, personExtId: 9001 },
    ]);
    prisma.employee.findMany.mockResolvedValue([
      { id: 'e1', wecomUserid: 'wangxl', phone: null, personExtId: 9001 },
    ]);
    const { client } = makeClient();
    const outcome = await new PersonMasterSyncService(prisma, client).reconcileItems([ITEM]);

    expect(prisma.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(prisma.staffAccount.updateMany).not.toHaveBeenCalled();
    expect(prisma.employee.updateMany).not.toHaveBeenCalled();
    expect(outcome.kept).toBe(3);
    expect(outcome.filled).toBe(0);
  });

  it('已有 personExtId 与 mono 映射不一致 → 不覆盖，进人工冲突清单', async () => {
    const prisma = makePrisma();
    prisma.storeStaff.findMany.mockResolvedValue([
      { id: 's1', externalId: 301, personExtId: 700, wecomUserid: 'wx1' },
    ]);
    const { client } = makeClient();
    const outcome = await new PersonMasterSyncService(prisma, client).reconcileItems([ITEM]);

    expect(prisma.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(outcome.conflict).toBe(1);
    expect(outcome.manual[0]).toMatchObject({
      table: 'channel_store_staff',
      id: 's1',
      status: 'conflict',
      candidates: [700, 9001],
    });
  });

  it('多命中/无命中不猜，进人工清单（ambiguous / no_match）', async () => {
    const prisma = makePrisma();
    const dup: PersonMapItem[] = [
      { ...ITEM, personId: 9001, expertIds: [301] },
      { ...ITEM, personId: 9002, expertIds: [301] },
    ];
    prisma.storeStaff.findMany.mockResolvedValue([
      { id: 's1', externalId: 301, personExtId: null, wecomUserid: null },
      { id: 's2', externalId: 399, personExtId: null, wecomUserid: null },
    ]);
    const { client } = makeClient();
    const outcome = await new PersonMasterSyncService(prisma, client).reconcileItems(dup);

    expect(prisma.storeStaff.updateMany).not.toHaveBeenCalled();
    expect(outcome.ambiguous).toBe(1);
    expect(outcome.noMatch).toBe(1);
    expect(outcome.manual.map((m) => m.status)).toEqual(['ambiguous', 'no_match']);
  });

  it('已合并的源端条目（mergedIntoId 非空）跳过不写', async () => {
    const prisma = makePrisma();
    prisma.storeStaff.findMany.mockResolvedValue([
      { id: 's1', externalId: 301, personExtId: null, wecomUserid: null },
    ]);
    const { client } = makeClient();
    const outcome = await new PersonMasterSyncService(prisma, client).reconcileItems([
      { ...ITEM, mergedIntoId: 9100 },
    ]);

    expect(outcome.skippedMerged).toBe(1);
    expect(prisma.storeStaff.findMany).not.toHaveBeenCalled();
  });
});
