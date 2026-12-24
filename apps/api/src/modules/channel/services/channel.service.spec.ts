import { describe, expect, it, vi } from 'vitest';
import { ChannelService } from './channel.service';

/** 门店列表：ACTIVE + 未软删、距离升序、staffCount、q 搜索、分页 */
function createService(stores: any[]) {
  const findMany = vi.fn(async (..._args: any[]) => stores);
  const count = vi.fn(async () => 0);
  const prisma: any = {
    store: { findMany },
    storeServiceItem: { count },
  };
  return { service: new ChannelService(prisma), findMany, count };
}

const store = (overrides: Record<string, any>) => ({
  id: 's1',
  name: '门店',
  address: '地址',
  phone: null,
  latitude: null,
  longitude: null,
  _count: { staff: 0 },
  ...overrides,
});

describe('ChannelService 门店列表', () => {
  it('有坐标：按 haversine 距离升序，无坐标门店排最后', async () => {
    const { service } = createService([
      store({ id: 'far', latitude: 31.0, longitude: 121.0, _count: { staff: 2 } }),
      store({ id: 'near', latitude: 30.001, longitude: 120.0, _count: { staff: 5 } }),
      store({ id: 'no-coord' }),
    ]);

    const result = await service.listStores({ lat: 30.0, lng: 120.0, page: 1, pageSize: 20 });

    expect(result.items.map((i) => i.id)).toEqual(['near', 'far', 'no-coord']);
    expect(result.items[0].distanceMeters).toBeLessThan(200);
    expect(result.items[1].distanceMeters).toBeGreaterThan(100000);
    expect(result.items[2].distanceMeters).toBeNull();
    expect(result.items[0].staffCount).toBe(5);
    expect(result.total).toBe(3);
  });

  it('无坐标：不计算距离，保留 DB 权重顺序', async () => {
    const { service } = createService([store({ id: 'a' }), store({ id: 'b' })]);

    const result = await service.listStores({ page: 1, pageSize: 20 });

    expect(result.items.map((i) => i.distanceMeters)).toEqual([null, null]);
    expect(result.items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('q 搜索名称/地址（大小写不敏感 contains），并只查 ACTIVE 未软删门店', async () => {
    const { service, findMany } = createService([]);

    await service.listStores({ q: '滨江', page: 1, pageSize: 20 });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          OR: [
            { name: { contains: '滨江', mode: 'insensitive' } },
            { address: { contains: '滨江', mode: 'insensitive' } },
          ],
        },
      }),
    );
  });

  it('内存分页：返回切片与总数', async () => {
    const { service } = createService([
      store({ id: 'a', latitude: 30.0, longitude: 120.0 }),
      store({ id: 'b', latitude: 30.1, longitude: 120.0 }),
      store({ id: 'c', latitude: 30.2, longitude: 120.0 }),
    ]);

    const result = await service.listStores({
      lat: 30.0,
      lng: 120.0,
      page: 2,
      pageSize: 2,
    });

    expect(result.items.map((i) => i.id)).toEqual(['c']);
    expect(result).toMatchObject({ total: 3, page: 2, pageSize: 2, totalPages: 2 });
  });

  it('haversine：1 纬度差约 111km', async () => {
    const { service } = createService([store({ id: 's', latitude: 31.0, longitude: 120.0 })]);

    const result = await service.listStores({ lat: 30.0, lng: 120.0 });

    expect(result.items[0].distanceMeters).toBeGreaterThan(110000);
    expect(result.items[0].distanceMeters).toBeLessThan(112000);
  });

  it('serviceItemId：该服务配置了适用门店时只查适用门店', async () => {
    const { service, findMany, count } = createService([store({ id: 's1' })]);
    count.mockResolvedValue(2);

    await service.listStores({ serviceItemId: 'si1', page: 1, pageSize: 20 });

    expect(count).toHaveBeenCalledWith({
      where: {
        serviceItemId: 'si1',
        status: 'ACTIVE',
        store: { status: 'ACTIVE', deletedAt: null },
      },
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          serviceLinks: { some: { serviceItemId: 'si1', status: 'ACTIVE' } },
        },
      }),
    );
  });

  it('serviceItemId：该服务未配置适用门店时不加限制', async () => {
    const { service, findMany, count } = createService([store({ id: 's1' })]);
    count.mockResolvedValue(0);

    await service.listStores({ serviceItemId: 'si-none', page: 1, pageSize: 20 });

    const where = findMany.mock.calls[0][0].where;
    expect(where.serviceLinks).toBeUndefined();
  });
});
