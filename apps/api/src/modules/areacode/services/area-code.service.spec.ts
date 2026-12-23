import { describe, expect, it, vi } from 'vitest';
import { AreaCodeService } from './area-code.service';

/** 区域码：resolve 分支 + 门店成员校验 + 默认全局码保护 */
function createCtx(opts: {
  areaCode?: any;
  stores?: any[];
  memberStoreIds?: string[];
  globalIds?: string[];
}) {
  const create = vi.fn(async ({ data }: any) => ({ id: 'new_ac', ...data }));
  const update = vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data }));
  const remove = vi.fn(async ({ where }: any) => ({ id: where.id }));
  const removeMany = vi.fn(async () => ({ count: 1 }));
  const memberDeleteMany = vi.fn(async () => ({ count: 0 }));
  const memberCreateMany = vi.fn(async ({ data }: any) => ({ count: data.length }));
  const baseAreaCode: any = opts.areaCode ?? null;
  const prisma: any = {
    areaCode: {
      findUnique: vi.fn(async ({ where }: any) => {
        if (!baseAreaCode) return null;
        if (where.code !== undefined && baseAreaCode.code === where.code) return baseAreaCode;
        if (where.id !== undefined && baseAreaCode.id === where.id) return baseAreaCode;
        return null;
      }),
      findMany: vi.fn(async ({ where }: any = {}) => {
        const globalSet = new Set(opts.globalIds ?? []);
        if (where?.memberStores?.none) {
          return (where.id?.in ?? [])
            .filter((id: string) => globalSet.has(id))
            .map((id: string) => ({ id }));
        }
        return [];
      }),
      create,
      update,
      delete: remove,
      deleteMany: removeMany,
    },
    areaCodeStore: {
      findMany: vi.fn(async () => (opts.memberStoreIds ?? []).map((storeId) => ({ storeId }))),
      deleteMany: memberDeleteMany,
      createMany: memberCreateMany,
    },
    store: {
      findMany: vi.fn(async ({ where }: any = {}) => {
        let list = [...(opts.stores ?? [])];
        if (where?.id?.in) list = list.filter((s: any) => where.id.in.includes(s.id));
        if (where?.liveCodeId && Object.prototype.hasOwnProperty.call(where.liveCodeId, 'not')) {
          list = list.filter((s: any) => s.liveCodeId != null && s.liveCode?.status === 'ACTIVE');
        }
        if (where?.latitude && Object.prototype.hasOwnProperty.call(where.latitude, 'not')) {
          list = list.filter((s: any) => s.latitude != null && s.longitude != null);
        }
        return list;
      }),
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  const settings: any = { get: vi.fn(() => 'https://scan.example.com') };
  const service = new AreaCodeService(prisma, settings);
  vi.spyOn(service, 'generateCode').mockResolvedValue('ac_test0001');
  return {
    service,
    create,
    update,
    remove,
    removeMany,
    prisma,
    memberCreateMany,
    memberDeleteMany,
  };
}

const AC_REGION = { id: 'ac1', name: '厦门', code: 'ac_region01', status: 'ACTIVE' };

const STORES = [
  {
    id: 's1',
    name: '厦门思明店',
    address: '思明区',
    phone: '1',
    latitude: 24.45,
    longitude: 118.09,
    liveCodeId: 'lc1',
    liveCode: { id: 'lc1', name: 'lc', qrUrl: 'q1', status: 'ACTIVE' },
  },
  {
    id: 's2',
    name: '厦门湖里店',
    address: '湖里区',
    phone: '2',
    latitude: 24.51,
    longitude: 118.15,
    liveCodeId: 'lc2',
    liveCode: { id: 'lc2', name: 'lc2', qrUrl: 'q2', status: 'ACTIVE' },
  },
  {
    id: 's4',
    name: '全国别家店',
    address: '杭州',
    phone: '4',
    latitude: 30.2,
    longitude: 120.2,
    liveCodeId: 'lc4',
    liveCode: { id: 'lc4', name: 'lc4', qrUrl: 'q4', status: 'ACTIVE' },
  },
];

describe('AreaCodeService.resolveNearest 区域码', () => {
  it('不带 storeId：先返回区域落地页数据，限定成员门店并按距离推荐', async () => {
    const { service } = createCtx({
      areaCode: AC_REGION,
      memberStoreIds: ['s1', 's2'],
      stores: STORES,
    });
    const result = await service.resolveNearest('ac_region01', {
      latitude: 24.5,
      longitude: 118.12,
    });
    expect(result.kind).toBe('REGION');
    expect(result.matchSource).toBeNull();
    expect(result.store).toBeNull();
    expect(result.stores?.map((s) => s.id)).toEqual(['s2', 's1']);
    expect(result.recommendedStoreId).toBe('s2');
  });

  it('带 storeId：返回所选成员门店，非成员不可被选中', async () => {
    const { service } = createCtx({
      areaCode: AC_REGION,
      memberStoreIds: ['s1', 's2'],
      stores: STORES,
    });
    const result = await service.resolveNearest('ac_region01', { storeId: 's1' });
    expect(result.store?.id).toBe('s1');
    expect(result.matchSource).toBe('REGION');
    const rejected = await service.resolveNearest('ac_region01', { storeId: 's4' });
    expect(rejected.store).toBeNull();
  });

  it('listStores 只返回区域成员门店', async () => {
    const { service } = createCtx({
      areaCode: AC_REGION,
      memberStoreIds: ['s1', 's2'],
      stores: STORES,
    });
    const result = await service.listStores('ac_region01');
    expect(result.kind).toBe('REGION');
    expect(result.stores.map((s) => s.id).sort()).toEqual(['s1', 's2']);
  });

  it('默认全局码（无成员）：全量就近匹配，kind=LEGACY_GLOBAL', async () => {
    const { service } = createCtx({
      areaCode: { ...AC_REGION, id: 'ac_global', code: 'ac_global01' },
      memberStoreIds: [],
      stores: STORES,
    });
    const result = await service.resolveNearest('ac_global01', {
      latitude: 24.5,
      longitude: 118.12,
    });
    expect(result.kind).toBe('LEGACY_GLOBAL');
    expect(result.store?.id).toBe('s2');
    expect(result.matchSource).toBe('GEO');
  });

  it('已停用区域码：拒绝解析', async () => {
    const { service } = createCtx({
      areaCode: { ...AC_REGION, status: 'DISABLED' },
      stores: STORES,
    });
    await expect(service.resolveNearest('ac_region01', {})).rejects.toMatchObject({
      errorCode: 'AREACODE_NOT_FOUND',
    });
  });
});

describe('AreaCodeService 创建/更新（门店成员）', () => {
  it('创建区域码：校验通过后写 area_codes + area_code_stores(store_id) 成员并去重', async () => {
    const { service, create, memberCreateMany } = createCtx({ stores: STORES });
    await service.createAreaCode({ name: '厦门', storeIds: ['s1', 's2', 's1'] } as any, 'admin1');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: '厦门', code: 'ac_test0001', createdById: 'admin1' }),
      }),
    );
    expect(memberCreateMany).toHaveBeenCalledWith({
      data: [
        { areaCodeId: 'new_ac', storeId: 's1' },
        { areaCodeId: 'new_ac', storeId: 's2' },
      ],
      skipDuplicates: true,
    });
  });

  it('创建校验：门店不存在/未绑定活码/停用均拒绝', async () => {
    const { service, create } = createCtx({
      stores: [STORES[0], { ...STORES[2], liveCodeId: null, liveCode: null }],
    });
    await expect(
      service.createAreaCode({ name: '厦门', storeIds: ['missing'] } as any, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_STORE_INVALID' });
    await expect(
      service.createAreaCode({ name: '厦门', storeIds: ['s1', 's4'] } as any, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_STORE_INVALID' });
    await expect(
      service.createAreaCode({ name: '厦门', storeIds: [] } as any, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_STORES_REQUIRED' });
    expect(create).not.toHaveBeenCalled();
  });

  it('更新区域码：替换成员门店', async () => {
    const { service, update, memberDeleteMany, memberCreateMany } = createCtx({
      areaCode: AC_REGION,
      memberStoreIds: ['s1'],
      stores: STORES,
    });
    await service.updateAreaCode('ac1', { name: '厦门新', storeIds: ['s2'] } as any, 'admin1');
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ac1' },
        data: expect.objectContaining({ name: '厦门新' }),
      }),
    );
    expect(memberDeleteMany).toHaveBeenCalledWith({ where: { areaCodeId: 'ac1' } });
    expect(memberCreateMany).toHaveBeenCalledWith({
      data: [{ areaCodeId: 'ac1', storeId: 's2' }],
      skipDuplicates: true,
    });
  });

  it('默认全局码：仅允许改名/启停，禁止配置所含门店', async () => {
    const { service, update, memberCreateMany } = createCtx({
      areaCode: { id: 'ac_global', name: '默认全局码', code: 'ac_global01', status: 'ACTIVE' },
      memberStoreIds: [],
      stores: STORES,
    });
    await service.updateAreaCode('ac_global', { name: '改名', status: 'DISABLED' } as any, 'a1');
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ac_global' },
        data: expect.objectContaining({ name: '改名', status: 'DISABLED' }),
      }),
    );
    await expect(
      service.updateAreaCode('ac_global', { storeIds: ['s1'] } as any, 'a1'),
    ).rejects.toMatchObject({ errorCode: 'AREACODE_DEFAULT_GLOBAL_LOCKED' });
    expect(memberCreateMany).not.toHaveBeenCalled();
  });
});

describe('AreaCodeService 删除保护', () => {
  it('默认全局码不可删除', async () => {
    const { service, remove } = createCtx({
      areaCode: { id: 'ac_global', name: '默认全局码', code: 'ac_global01', status: 'ACTIVE' },
      memberStoreIds: [],
    });
    await expect(service.removeAreaCode('ac_global')).rejects.toMatchObject({
      errorCode: 'AREACODE_DEFAULT_GLOBAL_PROTECTED',
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it('区域码可直接删除（成员/扫码级联清理）', async () => {
    const { service, remove } = createCtx({
      areaCode: AC_REGION,
      memberStoreIds: ['s1'],
    });
    await service.removeAreaCode('ac1');
    expect(remove).toHaveBeenCalledWith({ where: { id: 'ac1' } });
  });

  it('deleteMany：含默认全局码时整批拒绝', async () => {
    const { service, removeMany } = createCtx({ globalIds: ['ac_global'] });
    await expect(service.removeMany(['ac1', 'ac_global'])).rejects.toMatchObject({
      errorCode: 'AREACODE_DEFAULT_GLOBAL_PROTECTED',
    });
    expect(removeMany).not.toHaveBeenCalled();
  });
});
