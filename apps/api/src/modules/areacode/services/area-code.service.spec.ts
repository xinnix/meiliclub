import { describe, expect, it, vi } from 'vitest';
import { AreaCodeService } from './area-code.service';

/** 区域码/门店码：resolve 分支 + 批量生成幂等 + 区域成员校验 */
function createCtx(opts: {
  areaCode?: any;
  fixedStore?: any;
  stores?: any[];
  existingCodes?: string[]; // 已有固定码的 storeId
  memberRows?: Array<{
    storeCodeId: string;
    storeCode: { storeId: string | null; status: string };
  }>;
  storeCodeRows?: Array<{ id: string; storeId: string | null; status: string }>;
}) {
  const create = vi.fn(async ({ data }: any) => ({ id: 'new_ac', ...data }));
  const update = vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data }));
  const deleteMany = vi.fn(async () => ({ count: 0 }));
  const memberCreateMany = vi.fn(async ({ data }: any) => ({ count: data.length }));
  const prisma: any = {
    areaCode: {
      findUnique: vi.fn(async ({ where }: any) =>
        opts.areaCode && opts.areaCode.code === where.code ? opts.areaCode : null,
      ),
      findMany: vi.fn(async ({ where }: any = {}) => {
        if (where?.id?.in) {
          return (opts.storeCodeRows ?? []).filter((r) => where.id.in.includes(r.id));
        }
        return [];
      }),
      create,
      update,
    },
    areaCodeStore: {
      findMany: vi.fn(async () => opts.memberRows ?? []),
      deleteMany,
      createMany: memberCreateMany,
    },
    store: {
      // 固定码分支的直查（findFirst）
      findFirst: vi.fn(async () => opts.fixedStore ?? null),
      // 候选/批量候选（findMany）= 支持按 id in 过滤（区域成员限定）
      findMany: vi.fn(async ({ where }: any = {}) => {
        let list = (opts.stores ?? []).filter(
          (s: any) => !(opts.existingCodes ?? []).includes(s.id),
        );
        if (where?.id?.in) {
          list = list.filter((s: any) => where.id.in.includes(s.id));
        }
        if (where?.latitude?.not === null || where?.latitude?.not !== undefined) {
          // 全局匹配要求有坐标；区域码传 requireCoords=false 时不带该条件
          if (where.latitude && Object.prototype.hasOwnProperty.call(where.latitude, 'not')) {
            list = list.filter((s: any) => s.latitude != null && s.longitude != null);
          }
        }
        return list as any;
      }),
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const settings: any = { get: vi.fn(() => 'https://scan.example.com') };
  const service = new AreaCodeService(prisma, settings);
  // 拦截 generateCode（查重走 prisma.areaCode.findUnique，code 查询形状不同——直接 mock 方法）
  vi.spyOn(service, 'generateCode').mockResolvedValue('ac_test0001');
  return { service, create, update, prisma, deleteMany, memberCreateMany };
}

const AC_BASE = { id: 'ac1', name: '测试码', code: 'ac_fixed001', status: 'ACTIVE' };

describe('AreaCodeService.resolveNearest 固定门店码', () => {
  it('固定码：门店营业且绑定启用中活码 → 直达本店（无坐标也可），matchSource=FIXED', async () => {
    const { service } = createCtx({
      areaCode: { ...AC_BASE, storeId: 's1' },
      fixedStore: {
        id: 's1',
        name: '滨江店',
        address: 'x',
        phone: 'y',
        latitude: null, // 固定码无坐标也直达
        longitude: null,
        liveCode: { id: 'lc1', name: '店码', qrUrl: 'https://qrcode' },
      },
    });
    const result = await service.resolveNearest('ac_fixed001', {});
    expect(result.matchSource).toBe('FIXED');
    expect(result.store).toMatchObject({ id: 's1', name: '滨江店' });
    expect(result.store?.liveCode?.qrUrl).toBe('https://qrcode');
    expect(result.store?.latitude).toBeNull();
  });

  it('固定码：门店已停业 → store=null（H5 走手动选店兜底），仍标 FIXED', async () => {
    const { service } = createCtx({
      areaCode: { ...AC_BASE, storeId: 's1' },
      fixedStore: null, // findFirst 过滤掉停业店
    });
    const result = await service.resolveNearest('ac_fixed001', {});
    expect(result.store).toBeNull();
    expect(result.matchSource).toBe('FIXED');
  });

  it('全局码（无 storeId）：带坐标走就近匹配，matchSource=GEO', async () => {
    const { service } = createCtx({
      areaCode: { ...AC_BASE, storeId: null },
      stores: [
        {
          id: 's1',
          name: '滨江店',
          address: null,
          phone: null,
          latitude: 30.2,
          longitude: 120.2,
          liveCode: { id: 'lc1', name: 'lc', qrUrl: 'q' },
        },
        {
          id: 's2',
          name: '城西店',
          address: null,
          phone: null,
          latitude: 31.2,
          longitude: 121.2,
          liveCode: { id: 'lc2', name: 'lc2', qrUrl: 'q2' },
        },
      ],
    });
    const result = await service.resolveNearest('ac_fixed001', {
      latitude: 30.21,
      longitude: 120.21,
    });
    expect(result.matchSource).toBe('GEO');
    expect(result.store?.id).toBe('s1');
    expect(result.store?.distanceKm).not.toBeNull();
  });
});

describe('AreaCodeService.batchCreateForStores', () => {
  it('候选门店逐一生成，候选即过滤无活码店；重跑时已生成的被 findUnique 拦截', async () => {
    const existing: string[] = [];
    const { service, create, prisma } = createCtx({
      stores: [
        { id: 's1', name: '滨江店' },
        { id: 's2', name: '城西店' },
      ],
    });
    // 第一次调用 findUnique 返回 null（无已有码）；后续模拟 s1 已生成
    prisma.areaCode.findUnique = vi.fn(async ({ where }: any) =>
      where.storeId && existing.includes(where.storeId) ? { id: 'x' } : null,
    );
    create.mockImplementation(async ({ data }: any) => {
      existing.push(data.storeId);
      return data;
    });

    const first = await service.batchCreateForStores('admin1');
    expect(first).toEqual({ created: 2, skippedExisting: 0 });
    expect(create).toHaveBeenCalledTimes(2);

    const second = await service.batchCreateForStores('admin1');
    expect(second).toEqual({ created: 0, skippedExisting: 2 });
    expect(create).toHaveBeenCalledTimes(2); // 幂等：无新增
  });

  it('创建透传 storeId 并校验门店 ACTIVE', async () => {
    const { service, create, prisma } = createCtx({});
    prisma.store.findFirst = vi.fn(async () => null);
    await expect(
      service.createAreaCode({ name: 'x', storeId: 's_missing' } as any),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_STORE_NOT_FOUND' });
    expect(create).not.toHaveBeenCalled();

    prisma.store.findFirst = vi.fn(async () => ({ id: 's1' }));
    await service.createAreaCode({ name: 'x', storeId: 's1' } as any, 'admin1');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ storeId: 's1' }) }),
    );
  });
});

const REGION_MEMBER_ROWS = [
  { storeCodeId: 'sc1', storeCode: { storeId: 's1', status: 'ACTIVE' } },
  { storeCodeId: 'sc2', storeCode: { storeId: 's2', status: 'ACTIVE' } },
  { storeCodeId: 'sc3', storeCode: { storeId: 's3', status: 'ACTIVE' } },
];

const REGION_STORES = [
  {
    id: 's1',
    name: '厦门思明店',
    address: '思明区',
    phone: '1',
    latitude: 24.45,
    longitude: 118.09,
    liveCode: { id: 'lc1', name: 'lc', qrUrl: 'q1' },
  },
  {
    id: 's2',
    name: '厦门湖里店',
    address: '湖里区',
    phone: '2',
    latitude: 24.51,
    longitude: 118.15,
    liveCode: { id: 'lc2', name: 'lc2', qrUrl: 'q2' },
  },
  {
    id: 's4',
    name: '全国别家店',
    address: '杭州',
    phone: '4',
    latitude: 30.2,
    longitude: 120.2,
    liveCode: { id: 'lc4', name: 'lc4', qrUrl: 'q4' },
  },
];

describe('AreaCodeService 区域码（区域成员 = 门店码）', () => {
  const REGION_BASE = { id: 'ac_region', name: '厦门', code: 'ac_region1', status: 'ACTIVE' };

  it('区域码 resolve 不带 storeId：先返回区域落地页数据，限定区域成员门店并按距离推荐', async () => {
    const { service } = createCtx({
      areaCode: { ...REGION_BASE, storeId: null },
      memberRows: REGION_MEMBER_ROWS,
      stores: REGION_STORES,
    });
    const result = await service.resolveNearest('ac_region1', {
      latitude: 24.5,
      longitude: 118.12,
    });
    expect(result.kind).toBe('REGION');
    expect(result.matchSource).toBeNull();
    expect(result.store).toBeNull(); // 不直接透传门店卡
    expect(result.stores?.map((s) => s.id)).toEqual(['s2', 's1']); // 仅区域成员，不含 s4
    expect(result.recommendedStoreId).toBe('s2');
  });

  it('区域码带 storeId：返回所选区域成员门店', async () => {
    const { service } = createCtx({
      areaCode: { ...REGION_BASE, storeId: null },
      memberRows: REGION_MEMBER_ROWS,
      stores: REGION_STORES,
    });
    const result = await service.resolveNearest('ac_region1', { storeId: 's1' });
    expect(result.kind).toBe('REGION');
    expect(result.store?.id).toBe('s1');
    expect(result.matchSource).toBe('REGION');
    // 非区域成员不可被选中
    const rejected = await service.resolveNearest('ac_region1', { storeId: 's4' });
    expect(rejected.store).toBeNull();
  });

  it('区域码 listStores 只返回区域成员门店', async () => {
    const { service } = createCtx({
      areaCode: { ...REGION_BASE, storeId: null },
      memberRows: REGION_MEMBER_ROWS,
      stores: REGION_STORES,
    });
    const result = await service.listStores('ac_region1');
    expect(result.kind).toBe('REGION');
    expect(result.stores.map((s) => s.id).sort()).toEqual(['s1', 's2']);
  });

  it('历史全局码（无成员）：保持旧行为全量就近匹配，kind=LEGACY_GLOBAL', async () => {
    const { service } = createCtx({
      areaCode: { ...REGION_BASE, storeId: null },
      memberRows: [],
      stores: REGION_STORES,
    });
    const result = await service.resolveNearest('ac_region1', {
      latitude: 24.5,
      longitude: 118.12,
    });
    expect(result.kind).toBe('LEGACY_GLOBAL');
    expect(result.store?.id).toBe('s2');
    expect(result.matchSource).toBe('GEO');
  });

  it('门店码 kind=STORE：扫码直达本店', async () => {
    const { service } = createCtx({
      areaCode: { ...REGION_BASE, storeId: 's1' },
      fixedStore: {
        id: 's1',
        name: '厦门思明店',
        address: null,
        phone: null,
        latitude: 24.45,
        longitude: 118.09,
        liveCode: { id: 'lc1', name: 'lc', qrUrl: 'q1' },
      },
    });
    const result = await service.resolveNearest('ac_region1', {});
    expect(result.kind).toBe('STORE');
    expect(result.areaCode.kind).toBe('STORE');
    expect(result.store?.id).toBe('s1');
  });

  it('区域成员校验：不存在/非门店码/停用门店码均拒绝', async () => {
    const { service, create } = createCtx({
      areaCode: { ...REGION_BASE, storeId: null },
      storeCodeRows: [
        { id: 'sc1', storeId: 's1', status: 'ACTIVE' },
        { id: 'bad_region', storeId: null, status: 'ACTIVE' },
        { id: 'bad_disabled', storeId: 's2', status: 'DISABLED' },
      ],
    });
    await expect(
      service.createAreaCode({ name: '厦门', storeCodeIds: ['missing'] } as any, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_STORE_CODE_NOT_FOUND' });
    await expect(
      service.createAreaCode(
        { name: '厦门', storeCodeIds: ['sc1', 'bad_region'] } as any,
        'admin1',
      ),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_STORE_CODE_INVALID' });
    await expect(
      service.createAreaCode({ name: '厦门', storeCodeIds: ['bad_disabled'] } as any, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_STORE_CODE_INVALID' });
    expect(create).not.toHaveBeenCalled();
  });

  it('创建区域码：校验通过后写 area_codes + area_code_stores 成员', async () => {
    const { service, create, memberCreateMany } = createCtx({
      areaCode: { ...REGION_BASE, storeId: null },
      storeCodeRows: [
        { id: 'sc1', storeId: 's1', status: 'ACTIVE' },
        { id: 'sc2', storeId: 's2', status: 'ACTIVE' },
      ],
    });
    // 区域码 code 由 generateCode 返回 ac_test0001
    await service.createAreaCode(
      { name: '厦门', storeCodeIds: ['sc1', 'sc2', 'sc1'] } as any,
      'admin1',
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: '厦门', code: 'ac_test0001', createdById: 'admin1' }),
      }),
    );
    expect(memberCreateMany).toHaveBeenCalledWith({
      data: [
        { areaCodeId: 'new_ac', storeCodeId: 'sc1' },
        { areaCodeId: 'new_ac', storeCodeId: 'sc2' },
      ],
      skipDuplicates: true,
    });
  });

  it('update 互斥校验：storeId 与 storeCodeIds 不能同时存在', async () => {
    const { service } = createCtx({
      areaCode: { ...REGION_BASE, storeId: null },
    });
    // getOneOrThrowLocal 走 areaCode.findUnique({ where: { id } })，mock 只按 code 命中 → 需覆盖
    const prismaRef = (service as any).prisma;
    prismaRef.areaCode.findUnique = vi.fn(async () => ({ ...REGION_BASE, storeId: null }));
    await expect(
      service.updateAreaCode('ac_region', { storeId: 's1', storeCodeIds: ['sc1'] } as any, 'a1'),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_SCOPE_CONFLICT' });
  });
});
