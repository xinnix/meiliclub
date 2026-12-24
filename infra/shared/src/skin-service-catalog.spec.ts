import { describe, expect, it } from 'vitest';
import {
  ChannelStoreListQuerySchema,
  CreateServiceCategorySchema,
  CreateSkinServiceItemSchema,
  CreateStoreSchema,
  UpdateServiceCategorySchema,
  UpdateSkinServiceItemSchema,
  UpdateStoreSchema,
} from './index.js';

describe('服务目录契约（P1/P2）', () => {
  it('CreateSkinServiceItemSchema：接受分类/原价/多图/适用门店并给默认值', () => {
    const parsed = CreateSkinServiceItemSchema.parse({
      name: '水润焕活护理',
      priceFen: 39800,
      categoryId: 'c_hydrate',
      originalPriceFen: 49800,
      images: ['images/a.jpg', 'images/b.jpg'],
      storeIds: ['s1', 's2'],
    });
    expect(parsed).toMatchObject({
      categoryId: 'c_hydrate',
      originalPriceFen: 49800,
      images: ['images/a.jpg', 'images/b.jpg'],
      storeIds: ['s1', 's2'],
      status: 'ACTIVE',
      sort: 0,
    });
    // 不传 images 默认空数组
    expect(CreateSkinServiceItemSchema.parse({ name: '基础护理', priceFen: 0 }).images).toEqual([]);
    // 多图最多 9 张；原价不能为负
    expect(
      CreateSkinServiceItemSchema.safeParse({
        name: 'x',
        priceFen: 1,
        images: Array.from({ length: 10 }, () => 'a.jpg'),
      }).success,
    ).toBe(false);
    expect(
      CreateSkinServiceItemSchema.safeParse({ name: 'x', priceFen: 1, originalPriceFen: -1 })
        .success,
    ).toBe(false);
  });

  it('UpdateSkinServiceItemSchema：允许清除分类/原价，storeIds 可传空数组', () => {
    const parsed = UpdateSkinServiceItemSchema.parse({
      categoryId: null,
      originalPriceFen: null,
      storeIds: [],
    });
    expect(parsed).toMatchObject({ categoryId: null, originalPriceFen: null, storeIds: [] });
  });

  it('CreateServiceCategorySchema：名称去空格、默认排序与状态', () => {
    const parsed = CreateServiceCategorySchema.parse({ name: '  补水保湿 ' });
    expect(parsed).toEqual({ name: '补水保湿', sort: 0, status: 'ACTIVE' });
    expect(CreateServiceCategorySchema.safeParse({ name: '' }).success).toBe(false);
  });

  it('UpdateServiceCategorySchema：支持 parentId=null 升为一级', () => {
    expect(UpdateServiceCategorySchema.parse({ parentId: null })).toEqual({ parentId: null });
  });

  it('Store 契约支持 image 图片字段', () => {
    expect(CreateStoreSchema.parse({ name: '滨江店', image: 'images/store/a.jpg' })).toMatchObject({
      image: 'images/store/a.jpg',
    });
    expect(UpdateStoreSchema.parse({ image: null })).toEqual({ image: null });
  });

  it('门店列表查询接受 serviceItemId（按服务适用门店过滤）', () => {
    expect(ChannelStoreListQuerySchema.parse({ serviceItemId: 'si1' })).toMatchObject({
      serviceItemId: 'si1',
    });
    expect(ChannelStoreListQuerySchema.safeParse({ unknown: '1' }).success).toBe(false);
  });
});
