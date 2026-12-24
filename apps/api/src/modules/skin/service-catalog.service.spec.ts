import { describe, expect, it, vi } from 'vitest';
import {
  ServiceCatalogService,
  buildCategoryTree,
  resolveCategoryFilterIds,
} from './service-catalog.service';

const categories = [
  { id: 'c_face', name: '面部护理', parentId: null, sort: 0 },
  { id: 'c_hydrate', name: '补水保湿', parentId: 'c_face', sort: 0 },
  { id: 'c_repair', name: '清洁修护', parentId: 'c_face', sort: 1 },
  { id: 'c_orphan', name: '孤儿分类', parentId: 'c_missing', sort: 2 },
];
const categoryRows = categories.map(({ id, name, parentId, sort }) => ({
  id,
  name,
  parentId,
  sort,
}));

const item = (overrides: Record<string, any> = {}) => ({
  id: 'i1',
  name: '水润焕活护理',
  description: '针对干燥缺水肌肤的深层补水护理',
  coverImage: 'images/svc/a.jpg',
  priceFen: 39800,
  originalPriceFen: 49800,
  durationMin: 60,
  categoryId: 'c_hydrate',
  categoryRef: { id: 'c_hydrate', name: '补水保湿', parentId: 'c_face' },
  ...overrides,
});

function createService(opts: { items?: any[]; detail?: any } = {}) {
  const categoryFindMany = vi.fn(async () => categoryRows);
  const itemFindMany = vi.fn(async () => opts.items ?? []);
  const itemFindFirst = vi.fn(async () => opts.detail ?? null);
  const prisma: any = {
    serviceCategory: { findMany: categoryFindMany },
    skinServiceItem: { findMany: itemFindMany, findFirst: itemFindFirst },
  };
  return {
    service: new ServiceCatalogService(prisma),
    categoryFindMany,
    itemFindMany,
    itemFindFirst,
  };
}

describe('service-catalog 纯函数', () => {
  it('buildCategoryTree 按二级分类计数聚合，一级为直属 + 子级之和，孤儿二级不进入树', () => {
    const tree = buildCategoryTree(
      categoryRows,
      new Map([
        ['c_hydrate', 1],
        ['c_repair', 2],
        ['c_orphan', 5],
      ]),
    );
    expect(tree).toHaveLength(1);
    expect(tree[0].name).toBe('面部护理');
    expect(tree[0].serviceCount).toBe(3);
    expect(tree[0].children.map((c) => [c.name, c.serviceCount])).toEqual([
      ['补水保湿', 1],
      ['清洁修护', 2],
    ]);
  });

  it('resolveCategoryFilterIds：一级展开全部二级，二级只匹配自身', () => {
    expect(resolveCategoryFilterIds(categoryRows, 'c_face')).toEqual([
      'c_face',
      'c_hydrate',
      'c_repair',
    ]);
    expect(resolveCategoryFilterIds(categoryRows, 'c_repair')).toEqual(['c_repair']);
  });
});

describe('ServiceCatalogService.getCatalog', () => {
  it('只查 ACTIVE 未软删分类与服务，返回分类树 + 卡片（分类数量为全量 ACTIVE 计数）', async () => {
    const { service, categoryFindMany, itemFindMany } = createService({
      items: [
        item(),
        item({
          id: 'i2',
          name: '小气泡',
          description: '深层清洁',
          categoryId: 'c_repair',
          categoryRef: { id: 'c_repair', name: '清洁修护', parentId: 'c_face' },
        }),
      ],
    });

    const res = await service.getCatalog();

    expect(categoryFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'ACTIVE', deletedAt: null } }),
    );
    expect(itemFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'ACTIVE', deletedAt: null } }),
    );
    expect(res.categories[0].children).toEqual([
      { id: 'c_hydrate', name: '补水保湿', parentId: 'c_face', sort: 0, serviceCount: 1 },
      { id: 'c_repair', name: '清洁修护', parentId: 'c_face', sort: 1, serviceCount: 1 },
    ]);
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({
      id: 'i1',
      priceFen: 39800,
      originalPriceFen: 49800,
      categoryId: 'c_hydrate',
      categoryName: '补水保湿',
      parentCategoryId: 'c_face',
    });
    // 卡片不透出 description
    expect((res.items[0] as any).description).toBeUndefined();
  });

  it('q 按名称/描述搜索（大小写不敏感）', async () => {
    const { service } = createService({
      items: [item(), item({ id: 'i2', name: '小气泡深层清洁', description: '针对毛孔粗大' })],
    });
    const res = await service.getCatalog({ q: ' 毛孔 ' });
    expect(res.items.map((i) => i.id)).toEqual(['i2']);
  });

  it('categoryId 传一级分类返回其全部二级服务，传二级只返回该二级', async () => {
    const { service } = createService({
      items: [
        item(),
        item({
          id: 'i2',
          categoryId: 'c_repair',
          categoryRef: { id: 'c_repair', name: '清洁修护', parentId: 'c_face' },
        }),
        item({ id: 'i3', categoryId: null, categoryRef: null }),
      ],
    });
    const byParent = await service.getCatalog({ categoryId: 'c_face' });
    expect(byParent.items.map((i) => i.id)).toEqual(['i1', 'i2']);
    const byChild = await service.getCatalog({ categoryId: 'c_repair' });
    expect(byChild.items.map((i) => i.id)).toEqual(['i2']);
  });

  it('无服务时分类树计数为 0、items 为空数组', async () => {
    const { service } = createService({ items: [] });
    const res = await service.getCatalog();
    expect(res.categories[0].serviceCount).toBe(0);
    expect(res.categories[0].children.every((c) => c.serviceCount === 0)).toBe(true);
    expect(res.items).toEqual([]);
  });
});

describe('ServiceCatalogService.getDetail', () => {
  const store = (id: string, lat: number | null, lng: number | null) => ({
    store: {
      id,
      name: id,
      city: '杭州',
      address: '滨江路 1 号',
      phone: '0571-1',
      image: 'images/store/a.jpg',
      latitude: lat,
      longitude: lng,
    },
  });

  it('不存在/已下架返回 null', async () => {
    const { service, itemFindFirst } = createService({ detail: null });
    expect(await service.getDetail('nope')).toBeNull();
    expect(itemFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'nope', status: 'ACTIVE', deletedAt: null },
      }),
    );
  });

  it('带坐标：按距离升序，无坐标门店排最后；无坐标不带距离', async () => {
    const { service } = createService({
      detail: {
        id: 'i1',
        name: '水润焕活护理',
        description: 'desc',
        durationMin: 60,
        priceFen: 39800,
        originalPriceFen: 49800,
        coverImage: 'images/a.jpg',
        images: ['images/a.jpg', 'images/b.jpg'],
        concerns: ['缺水干燥'],
        categoryId: 'c_hydrate',
        categoryRef: {
          id: 'c_hydrate',
          name: '补水保湿',
          parentId: 'c_face',
          parent: { id: 'c_face', name: '面部护理' },
        },
        storeLinks: [
          store('far', 31.0, 121.0),
          store('near', 30.001, 120.0),
          store('nocoord', null, null),
        ],
      },
    });

    const res = await service.getDetail('i1', { lat: 30.0, lng: 120.0 });
    expect(res?.stores.map((s) => s.id)).toEqual(['near', 'far', 'nocoord']);
    expect(res?.stores[0].distanceMeters).toBeLessThan(200);
    expect(res?.stores[1].distanceMeters).toBeGreaterThan(100000);
    expect(res?.stores[2].distanceMeters).toBeNull();
    expect(res).toMatchObject({
      images: ['images/a.jpg', 'images/b.jpg'],
      concerns: ['缺水干燥'],
      categoryName: '补水保湿',
      parentCategoryName: '面部护理',
    });
  });

  it('未传坐标：保持配置顺序，distanceMeters 全为 null', async () => {
    const { service } = createService({
      detail: {
        id: 'i1',
        name: 'x',
        description: null,
        durationMin: null,
        priceFen: 0,
        originalPriceFen: null,
        coverImage: null,
        images: undefined,
        concerns: null,
        categoryId: null,
        categoryRef: null,
        storeLinks: [store('a', 30, 120), store('b', 31, 121)],
      },
    });
    const res = await service.getDetail('i1');
    expect(res?.stores.map((s) => [s.id, s.distanceMeters])).toEqual([
      ['a', null],
      ['b', null],
    ]);
    expect(res?.images).toEqual([]);
    expect(res?.concerns).toEqual([]);
  });
});
