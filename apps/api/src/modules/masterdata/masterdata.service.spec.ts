import { describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import {
  MASTER_DATA_SWITCH_BLOCKED_ERROR_CODE,
  MASTER_DATA_SWITCH_NEEDS_CONFIRM_ERROR_CODE,
} from '@meiliclub/shared';
import { BusinessException } from '../../core/exceptions';
import { MasterDataService, type MasterDataActor } from './masterdata.service';

const SUPER_ADMIN: MasterDataActor = {
  id: 'admin-1',
  email: 'super@example.com',
  roles: [{ slug: 'super_admin' }],
};
const OPERATOR: MasterDataActor = {
  id: 'admin-2',
  email: 'ops@example.com',
  roles: [{ slug: 'operator' }],
  permissions: ['setting:masterdata:update'],
};

const NOW_ISO = new Date().toISOString();

interface FakeData {
  employees?: any[];
  storeStaffs?: any[];
  stores?: any[];
  dealers?: any[];
  products?: any[];
  cursors?: any[];
  dealerCount?: number;
  storeStaffCount?: number;
  productDictCount?: number;
  storeTotalCount?: number;
  storeWithExternalIdCount?: number;
  storeStaffWithStoreCount?: number;
  storeStaffPairedCount?: number;
  storeStaffWithExtIdCount?: number;
  storeStaffWithWecomCount?: number;
}

function makeFixture(settingsInit: Record<string, string> = {}, data: FakeData = {}) {
  const defaults = {
    ITEMCODE_ENABLED: 'true',
    ITEMCODE_API_URL: 'https://itemcode.example.com/api',
    ITEMCODE_APP_ID: 'app',
    ITEMCODE_APP_SECRET: 'secret',
    PERSON_MASTER_RECONCILE_STATE: JSON.stringify({
      at: NOW_ISO,
      ok: true,
      scanned: 3,
      filled: 3,
      manualCount: 0,
    }),
    ORG_PROJECTION_APPLIED_REVISION: '12',
    ORG_PROJECTION_APPLIED_AT: NOW_ISO,
    ORG_PROJECTION_APPLIED_FULL: 'true',
  };
  const values = new Map<string, string>(Object.entries({ ...defaults, ...settingsInit }));
  const settings = {
    get: vi.fn((key: string) => values.get(key)),
    setMany: vi.fn(async (_group: string, next: Record<string, string>) => {
      for (const [k, v] of Object.entries(next)) values.set(k, v);
    }),
  };
  const events = { emit: vi.fn(async (_input: any) => ({})) };

  const employees = data.employees ?? [
    {
      id: 'e1',
      name: '小王',
      phone: '13800000001',
      wecomUserid: 'wx1',
      personExtId: 101,
      isActive: true,
    },
  ];
  const storeStaffs = data.storeStaffs ?? [
    {
      id: 's1',
      name: '小王(美容师)',
      phone: '13800000001',
      externalId: 301,
      storeId: 'st1',
      storeExternalId: 501,
      employeeId: 'e1',
      personExtId: 101,
      wecomUserid: 'wx1',
    },
  ];
  const stores = data.stores ?? [
    { id: 'st1', name: '滨江店', externalId: 501, dealerId: 'd1', deletedAt: null },
  ];
  const dealers = data.dealers ?? [{ id: 'd1', name: '经销商A', externalId: 11, isActive: true }];
  const products = data.products ?? [{ id: 'p1', name: '同步商品', itemcodeExternalId: 'IC-1' }];
  const cursors = data.cursors ?? [
    {
      dictType: 'DEALERS',
      lastStatus: 'OK',
      lastIncrSyncAt: new Date(),
      lastFullCheckAt: new Date(),
    },
    {
      dictType: 'EXPERTS',
      lastStatus: 'OK',
      lastIncrSyncAt: new Date(),
      lastFullCheckAt: new Date(),
    },
    {
      dictType: 'PRODUCTS',
      lastStatus: 'OK',
      lastIncrSyncAt: new Date(),
      lastFullCheckAt: new Date(),
    },
  ];

  const storeStaffCount = data.storeStaffCount ?? 3;
  const prisma: any = {
    employee: { findMany: vi.fn(async () => employees) },
    storeStaff: {
      findMany: vi.fn(async () => storeStaffs),
      count: vi.fn(async (args?: any) => {
        const where = args?.where ?? {};
        if (where.storeId) return data.storeStaffWithStoreCount ?? storeStaffCount;
        if (where.employeeId) return data.storeStaffPairedCount ?? storeStaffCount;
        if (where.personExtId) return data.storeStaffWithExtIdCount ?? storeStaffCount;
        if (where.wecomUserid) return data.storeStaffWithWecomCount ?? storeStaffCount;
        return storeStaffCount;
      }),
    },
    store: {
      findMany: vi.fn(async () => stores),
      count: vi.fn(async (args?: any) => {
        const where = args?.where ?? {};
        if (where.externalId)
          return data.storeWithExternalIdCount ?? data.storeTotalCount ?? stores.length;
        return data.storeTotalCount ?? stores.length;
      }),
    },
    dealer: {
      findMany: vi.fn(async () => dealers),
      count: vi.fn(async () => data.dealerCount ?? dealers.length),
    },
    product: { findMany: vi.fn(async () => products) },
    itemcodeProduct: {
      count: vi.fn(async () => data.productDictCount ?? products.length),
    },
    itemcodeSyncCursor: { findMany: vi.fn(async () => cursors) },
  };

  const service = new MasterDataService(prisma, settings as any, events);
  return { service, settings, events, prisma, values };
}

describe('MasterDataService status', () => {
  it('返回总模式/分域模式与超管标记（默认 LOCAL；分域覆盖优先生效）', () => {
    const { service } = makeFixture({
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_PRODUCT_DICT: 'LOCAL',
    });
    const superView = service.status(SUPER_ADMIN);
    expect(superView.modes.source).toBe('MONO');
    expect(superView.modes.domains.ORG_PERSON).toBe('MONO');
    expect(superView.modes.domains.PRODUCT_DICT).toBe('LOCAL');
    expect(superView.isSuperAdmin).toBe(true);
    expect(superView.canSwitch).toBe(true);

    const opView = service.status(OPERATOR);
    expect(opView.isSuperAdmin).toBe(false);
    expect(opView.canSwitch).toBe(false);
  });
});

describe('MasterDataService previewSwitch', () => {
  it('ORG_PERSON / STORE_DEALER / PRODUCT_DICT 三类清单分类（可自动纳管 / 仅本地 / 冲突）', async () => {
    const { service } = makeFixture(
      {},
      {
        employees: [
          {
            id: 'e1',
            name: '对齐员工',
            phone: '13800000001',
            wecomUserid: 'wx1',
            personExtId: 101,
            isActive: true,
          },
          {
            id: 'e2',
            name: '纯后台员工',
            phone: '13800000002',
            wecomUserid: 'wx2',
            personExtId: null,
            isActive: true,
          },
          {
            id: 'e3',
            name: '占号员工',
            phone: '13800000003',
            wecomUserid: 'wx3',
            personExtId: 303,
            isActive: true,
          },
          {
            id: 'e4',
            name: '冲突员工',
            phone: '13800000004',
            wecomUserid: 'wx4',
            personExtId: null,
            isActive: true,
          },
        ],
        storeStaffs: [
          {
            id: 's1',
            name: '对齐美容师',
            phone: '13800000001',
            externalId: 301,
            storeId: 'st1',
            storeExternalId: 501,
            employeeId: 'e1',
            personExtId: 101,
            wecomUserid: 'wx1',
          },
          {
            id: 's2',
            name: '仅本地美容师',
            phone: null,
            externalId: 302,
            storeId: 'st1',
            storeExternalId: 501,
            employeeId: null,
            personExtId: null,
            wecomUserid: null,
          },
          {
            id: 's3',
            name: '双键冲突美容师',
            phone: null,
            externalId: 303,
            storeId: 'st1',
            storeExternalId: 501,
            employeeId: null,
            personExtId: 303,
            wecomUserid: 'wx4',
          },
        ],
        products: [
          { id: 'p1', name: '同步商品', itemcodeExternalId: 'IC-1' },
          { id: 'p2', name: '本地商品', itemcodeExternalId: null },
        ],
        stores: [
          { id: 'st1', name: '同步门店', externalId: 501, dealerId: 'd1', deletedAt: null },
          { id: 'st2', name: '手工门店', externalId: null, dealerId: null, deletedAt: null },
          { id: 'st3', name: '孤儿同步门店', externalId: 502, dealerId: null, deletedAt: null },
        ],
      },
    );

    const preview = await service.previewSwitch('MONO');
    const org = preview.domains.find((d) => d.domain === 'ORG_PERSON')!;
    expect(org.auto.items.map((i) => i.id)).toContain('s1');
    expect(org.localOnly.items.map((i) => i.id)).toContain('s2');
    // s3 personExtId=303→e3 而 wecomUserid=wx4→e4，两键指向不同员工 → 冲突
    expect(org.conflicts.items.find((i) => i.id === 's3')?.reason).toContain(
      'personExtId 与 wecomUserid 指向不同员工',
    );
    // e3 的 personExtId 被占用且 s3 配对不一致；e2 无主键 / 美容师关联 → 仅本地
    expect(org.auto.items.map((i) => i.id)).toContain('e1');
    expect(org.localOnly.items.map((i) => i.id)).toContain('e2');
    expect(org.conflicts.total).toBeGreaterThan(0);

    const sd = preview.domains.find((d) => d.domain === 'STORE_DEALER')!;
    expect(sd.auto.items.map((i) => i.id)).toEqual(expect.arrayContaining(['d1', 'st1']));
    expect(sd.localOnly.items.map((i) => i.id)).toContain('st2');
    expect(sd.conflicts.items.map((i) => i.id)).toContain('st3');
    expect(sd.conflicts.items.find((i) => i.id === 'st3')?.reason).toContain('门店归属差异');

    const pd = preview.domains.find((d) => d.domain === 'PRODUCT_DICT')!;
    expect(pd.auto.items.map((i) => i.id)).toEqual(['p1']);
    expect(pd.localOnly.items.map((i) => i.id)).toEqual(['p2']);

    expect(preview.summary.auto).toBe(preview.domains.reduce((n, d) => n + d.auto.total, 0));
    expect(preview.summary.conflicts).toBeGreaterThan(0);
  });

  it('按 limit 截断明细但计数为全量（防爆）', async () => {
    const storeStaffs = Array.from({ length: 30 }, (_, i) => ({
      id: `s${i}`,
      name: `美容师${i}`,
      phone: null,
      externalId: 1000 + i,
      storeId: 'st1',
      storeExternalId: 501,
      employeeId: null,
      personExtId: null,
      wecomUserid: null,
    }));
    const { service } = makeFixture({}, { storeStaffs, employees: [] });
    const preview = await service.previewSwitch('MONO', { domain: 'ORG_PERSON', limit: 5 });
    expect(preview.domains).toHaveLength(1);
    const org = preview.domains[0];
    expect(org.localOnly.total).toBe(30);
    expect(org.localOnly.items).toHaveLength(5);
    expect(org.localOnly.truncated).toBe(true);
  });
});

describe('MasterDataService switchMode 权限与软门禁', () => {
  it('非超管（即使有 setting:masterdata:update 权限）→ FORBIDDEN', async () => {
    const { service, settings, events } = makeFixture();
    await expect(
      service.switchMode(OPERATOR, { target: 'MONO', confirm: true }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(settings.setMany).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('结构性阻断（ITEMCODE 未启用 / 凭据缺失 / 字典 0 行）→ 直接拒绝，confirm 也无法越过', async () => {
    const disabled = makeFixture({ ITEMCODE_ENABLED: 'false' });
    await expect(
      disabled.service.switchMode(SUPER_ADMIN, { target: 'MONO', confirm: true }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(BusinessException);
      const be = err as BusinessException;
      expect(be.errorCode).toBe(MASTER_DATA_SWITCH_BLOCKED_ERROR_CODE);
      expect(be.details.kind).toBe('structural');
      expect(be.details.structuralBlockers.join('')).toContain('ITEMCODE_ENABLED');
      return true;
    });
    expect(disabled.settings.setMany).not.toHaveBeenCalled();

    const noRows = makeFixture({}, { productDictCount: 0 });
    await expect(
      noRows.service.switchMode(SUPER_ADMIN, { target: 'MONO', confirm: true }),
    ).rejects.toMatchObject({ errorCode: MASTER_DATA_SWITCH_BLOCKED_ERROR_CODE });

    const badStatus = makeFixture(
      {},
      {
        cursors: [
          { dictType: 'DEALERS', lastStatus: 'ERROR', lastError: 'boom' },
          { dictType: 'EXPERTS', lastStatus: 'OK' },
          { dictType: 'PRODUCTS', lastStatus: 'OK' },
        ],
      },
    );
    await expect(
      badStatus.service.switchMode(SUPER_ADMIN, { target: 'MONO', confirm: true }),
    ).rejects.toSatisfy((err: unknown) => {
      const be = err as BusinessException;
      expect(be.errorCode).toBe(MASTER_DATA_SWITCH_BLOCKED_ERROR_CODE);
      expect(be.details.structuralBlockers.join('')).toContain('ERROR');
      return true;
    });
  });

  it('软阻断（仅本地行/冲突/未就绪）：未 confirm 拒绝并返回清单；confirm=true 强制通过并写审计', async () => {
    const { service, settings, events } = makeFixture(
      {},
      {
        employees: [
          {
            id: 'e1',
            name: '仅本地员工',
            phone: '13800000001',
            wecomUserid: 'wx1',
            personExtId: null,
            isActive: true,
          },
        ],
        storeStaffs: [],
        stores: [{ id: 'st1', name: '同步门店', externalId: 501, dealerId: 'd1', deletedAt: null }],
        products: [],
        productDictCount: 1,
      },
    );

    await expect(service.switchMode(SUPER_ADMIN, { target: 'MONO' })).rejects.toSatisfy(
      (err: unknown) => {
        expect(err).toBeInstanceOf(BusinessException);
        const be = err as BusinessException;
        expect(be.errorCode).toBe(MASTER_DATA_SWITCH_NEEDS_CONFIRM_ERROR_CODE);
        expect(be.details.kind).toBe('soft');
        expect(be.details.softBlockers.join('')).toContain('仅本地');
        return true;
      },
    );
    expect(settings.setMany).not.toHaveBeenCalled();

    const result = await service.switchMode(SUPER_ADMIN, {
      target: 'MONO',
      confirm: true,
      overrides: { PRODUCT_DICT: 'LOCAL' },
    });
    expect(result.success).toBe(true);
    expect(result.forced).toBe(true);
    expect(result.modes.source).toBe('MONO');
    expect(result.modes.domains.PRODUCT_DICT).toBe('LOCAL');
    expect(result.previewSummary?.localOnly).toBeGreaterThan(0);

    expect(settings.setMany).toHaveBeenCalledWith('masterdata', {
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_PRODUCT_DICT: 'LOCAL',
    });
    expect(events.emit).toHaveBeenCalledTimes(1);
    const event = events.emit.mock.calls[0][0];
    expect(event.type).toBe('masterdata.mode_changed');
    expect(event.source).toBe('system');
    expect(event.payload).toMatchObject({
      operatorId: 'admin-1',
      operatorEmail: 'super@example.com',
      target: 'MONO',
      previous: { source: 'LOCAL' },
      forced: true,
    });
    expect(event.payload.previewSummary).toMatchObject({
      conflicts: expect.any(Number),
      localOnly: expect.any(Number),
    });
  });

  it('全部就绪时切 MONO 无需 confirm，forced=false', async () => {
    const { service, settings, events } = makeFixture();
    const result = await service.switchMode(SUPER_ADMIN, { target: 'MONO' });
    expect(result.success).toBe(true);
    expect(result.forced).toBe(false);
    expect(result.modes.domains.ORG_PERSON).toBe('MONO');
    expect(settings.setMany).toHaveBeenCalledWith('masterdata', { MASTER_DATA_SOURCE: 'MONO' });
    expect(events.emit).toHaveBeenCalledTimes(1);
    expect(events.emit.mock.calls[0][0].payload.forced).toBe(false);
  });

  it('MONO→LOCAL 直接允许：不动数据、仅警告同步管道覆盖风险、记审计', async () => {
    const { service, settings, events } = makeFixture({
      MASTER_DATA_SOURCE: 'MONO',
      ITEMCODE_ENABLED: 'true',
      WECOM_ORG_SYNC_ENABLED: 'true',
    });
    const result = await service.switchMode(SUPER_ADMIN, { target: 'LOCAL' });
    expect(result.success).toBe(true);
    expect(result.modes.source).toBe('LOCAL');
    expect(result.warnings.join('')).toContain('同步管道仍开启');
    expect(result.warnings.join('')).toContain('一物一码字典同步');
    expect(result.warnings.join('')).toContain('企微组织同步');
    expect(settings.setMany).toHaveBeenCalledWith('masterdata', { MASTER_DATA_SOURCE: 'LOCAL' });
    const event = events.emit.mock.calls[0][0];
    expect(event.type).toBe('masterdata.mode_changed');
    expect(event.payload.previous.source).toBe('MONO');
    expect(event.payload.next.source).toBe('LOCAL');
    expect(event.payload.warnings.join('')).toContain('会被下次同步覆盖');
  });

  it('非法分域覆盖 → BAD_REQUEST', async () => {
    const { service } = makeFixture();
    await expect(
      service.switchMode(SUPER_ADMIN, {
        target: 'LOCAL',
        overrides: { PRODUCT_DICT: 'NOPE' as any },
      }),
    ).rejects.toBeInstanceOf(TRPCError);
  });
});

describe('MasterDataService readiness', () => {
  it('凭据缺失 / 未对账 / 无投影 → blocked + 阻断项与建议操作', async () => {
    const { service } = makeFixture({
      ITEMCODE_ENABLED: '',
      PERSON_MASTER_RECONCILE_STATE: '',
      ORG_PROJECTION_APPLIED_REVISION: '',
      ORG_PROJECTION_APPLIED_AT: '',
      ORG_PROJECTION_APPLIED_FULL: '',
    });
    const readiness = await service.readiness();
    expect(readiness.status).toBe('blocked');
    expect(readiness.checks.find((c) => c.key === 'itemcode.credentials')?.status).toBe('error');
    expect(readiness.checks.find((c) => c.key === 'person_map')?.status).toBe('warn');
    expect(readiness.checks.find((c) => c.key === 'org_projection')?.status).toBe('warn');
    expect(readiness.blockers.length).toBeGreaterThan(0);
    expect(readiness.suggestedActions.map((a) => a.kind)).toEqual(
      expect.arrayContaining(['fix_itemcode', 'reconcile_person_master', 'wait_projection']),
    );
  });

  it('全部就绪 + 覆盖率达标 → ready', async () => {
    const { service } = makeFixture();
    const readiness = await service.readiness();
    expect(readiness.status).toBe('ready');
    expect(readiness.blockers).toEqual([]);
    expect(readiness.suggestedActions).toEqual([]);
    expect(readiness.checks.find((c) => c.key === 'coverage')?.status).toBe('ok');
    const dicts = readiness.metrics.dicts as any[];
    expect(dicts).toHaveLength(3);
  });

  it('字典超 2 小时未同步 → stale；覆盖率不足 → partial', async () => {
    const old = new Date(Date.now() - 5 * 3600_000);
    const staleDict = makeFixture(
      {},
      {
        cursors: [
          { dictType: 'DEALERS', lastStatus: 'OK', lastIncrSyncAt: old, lastFullCheckAt: old },
          {
            dictType: 'EXPERTS',
            lastStatus: 'OK',
            lastIncrSyncAt: new Date(),
            lastFullCheckAt: new Date(),
          },
          {
            dictType: 'PRODUCTS',
            lastStatus: 'OK',
            lastIncrSyncAt: new Date(),
            lastFullCheckAt: new Date(),
          },
        ],
      },
    );
    const staleReadiness = await staleDict.service.readiness();
    expect(staleReadiness.status).toBe('stale');
    expect(staleReadiness.checks.find((c) => c.key === 'dict.dealers')?.status).toBe('stale');
    expect(
      staleReadiness.suggestedActions.some(
        (a) => a.kind === 'trigger_dict_full' && a.dictType === 'dealers',
      ),
    ).toBe(true);

    const lowCoverage = makeFixture(
      {},
      {
        storeTotalCount: 10,
        storeWithExternalIdCount: 4,
        storeStaffCount: 10,
        storeStaffWithStoreCount: 10,
        storeStaffWithExtIdCount: 10,
        storeStaffWithWecomCount: 10,
      },
    );
    const partialReadiness = await lowCoverage.service.readiness();
    expect(partialReadiness.status).toBe('partial');
    expect(partialReadiness.checks.find((c) => c.key === 'coverage')?.message).toContain(
      '门店 externalId 覆盖率 40%',
    );
  });
});
