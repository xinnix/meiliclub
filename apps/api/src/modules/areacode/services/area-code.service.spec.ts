import { describe, expect, it, vi } from 'vitest';
import { AreaCodeService } from './area-code.service';

/** 区域码固定门店码：resolve 直达分支 + 批量生成幂等 */
function createCtx(opts: {
  areaCode?: any;
  fixedStore?: any;
  stores?: any[];
  existingCodes?: string[]; // 已有固定码的 storeId
}) {
  const create = vi.fn(async ({ data }: any) => data);
  const prisma: any = {
    areaCode: {
      findUnique: vi.fn(async ({ where }: any) =>
        opts.areaCode && opts.areaCode.code === where.code ? opts.areaCode : null,
      ),
      findUniqueStoreScoped: undefined,
      create,
    },
    store: {
      // 固定码分支的直查（findFirst）
      findFirst: vi.fn(async () => opts.fixedStore ?? null),
      // 批量候选（findMany）
      findMany: vi.fn(
        async () =>
          (opts.stores ?? []).filter((s: any) => !(opts.existingCodes ?? []).includes(s.id)) as any,
      ),
    },
  };
  const settings: any = { get: vi.fn(() => 'https://scan.example.com') };
  const service = new AreaCodeService(prisma, settings);
  // 拦截 generateCode（查重走 prisma.areaCode.findUnique，code 查询形状不同——直接 mock 方法）
  vi.spyOn(service, 'generateCode').mockResolvedValue('ac_test0001');
  return { service, create, prisma };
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
