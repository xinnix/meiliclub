import type { ServiceCard, ServiceCategoryNode } from '@/api/service'
import { describe, expect, it } from 'vitest'
import {
  filterCardsByCategory,
  formatDistanceKm,
  formatDistanceLine,
  formatPriceFen,
  groupCardsByCategory,
  hasOriginalPrice,
  resolveCatalogSelection,
  resolveVisibleGroups,
} from './service-catalog'

function card(overrides: Partial<ServiceCard> = {}): ServiceCard {
  return {
    id: 'i1',
    name: '水润焕活护理',
    coverImage: null,
    priceFen: 39800,
    originalPriceFen: 49800,
    durationMin: 60,
    categoryId: 'c_hydrate',
    categoryName: '补水保湿',
    parentCategoryId: 'c_face',
    ...overrides,
  }
}

function categories(): ServiceCategoryNode[] {
  return [
    {
      id: 'c_face',
      name: '面部护理',
      parentId: null,
      sort: 1,
      serviceCount: 2,
      children: [
        { id: 'c_hydrate', name: '补水保湿', parentId: 'c_face', sort: 1, serviceCount: 1 },
        { id: 'c_repair', name: '清洁修护', parentId: 'c_face', sort: 2, serviceCount: 1 },
      ],
    },
    {
      id: 'c_body',
      name: '身体护理',
      parentId: null,
      sort: 2,
      serviceCount: 1,
      children: [{ id: 'c_relax', name: '舒缓放松', parentId: 'c_body', sort: 1, serviceCount: 1 }],
    },
  ]
}

describe('服务目录纯函数', () => {
  it('hasOriginalPrice：仅原价高于现价才显示划线价', () => {
    expect(hasOriginalPrice(39800, 49800)).toBe(true)
    expect(hasOriginalPrice(39800, 39800)).toBe(false)
    expect(hasOriginalPrice(39800, 29800)).toBe(false)
    expect(hasOriginalPrice(39800, null)).toBe(false)
    expect(hasOriginalPrice(39800, undefined)).toBe(false)
  })

  it('formatPriceFen：整元不补小数，非整元两位，0/非法值显示免费', () => {
    expect(formatPriceFen(39800)).toBe('¥398')
    expect(formatPriceFen(39850)).toBe('¥398.50')
    expect(formatPriceFen(0)).toBe('免费')
    expect(formatPriceFen(-1)).toBe('免费')
  })

  it('formatDistanceKm / formatDistanceLine：<10km 保留 1 位，其余取整，无距离不显示', () => {
    expect(formatDistanceKm(860)).toBe('0.9 km')
    expect(formatDistanceKm(12500)).toBe('13 km')
    expect(formatDistanceKm(null)).toBe('')
    expect(formatDistanceKm(undefined)).toBe('')
    expect(formatDistanceKm(-1)).toBe('')
    expect(formatDistanceLine(3200)).toBe('当前门店距您：3.2 km')
    expect(formatDistanceLine(null)).toBe('')
  })

  it('groupCardsByCategory：保持输入顺序，无分类归入「其他服务」', () => {
    const groups = groupCardsByCategory([
      card({ id: 'a', categoryId: 'c1', categoryName: '补水保湿' }),
      card({ id: 'b', categoryId: 'c2', categoryName: '清洁修护' }),
      card({ id: 'c', categoryId: 'c1', categoryName: '补水保湿' }),
      card({ id: 'd', categoryId: null, categoryName: null }),
    ])
    expect(groups.map((g) => [g.categoryName, g.items.map((i) => i.id)])).toEqual([
      ['补水保湿', ['a', 'c']],
      ['清洁修护', ['b']],
      ['其他服务', ['d']],
    ])
  })

  it('filterCardsByCategory：只返回当前二级分类卡片', () => {
    const items = [card({ id: 'a' }), card({ id: 'b', categoryId: 'c_repair' })]
    expect(filterCardsByCategory(items, 'c_repair').map((i) => i.id)).toEqual(['b'])
    expect(filterCardsByCategory(items, 'c_none')).toEqual([])
  })
})

describe('服务目录选中态校正（hub 页分类切换）', () => {
  it('无分类 → 两个选中态都清空', () => {
    expect(resolveCatalogSelection([], 'c_face', 'c_hydrate')).toEqual({
      level1Id: '',
      level2Id: '',
    })
  })

  it('一级失效 → 回落首个一级及其首个二级', () => {
    expect(resolveCatalogSelection(categories(), 'c_gone', 'c_relax')).toEqual({
      level1Id: 'c_face',
      level2Id: 'c_hydrate',
    })
  })

  it('二级不属于当前一级 → 回落当前一级首个二级', () => {
    expect(resolveCatalogSelection(categories(), 'c_body', 'c_hydrate')).toEqual({
      level1Id: 'c_body',
      level2Id: 'c_relax',
    })
  })

  it('选中态有效 → 原样保留', () => {
    expect(resolveCatalogSelection(categories(), 'c_face', 'c_repair')).toEqual({
      level1Id: 'c_face',
      level2Id: 'c_repair',
    })
  })

  it('一级无子分类 → 二级为空串', () => {
    const tree: ServiceCategoryNode[] = [
      { id: 'c_empty', name: '空分类', parentId: null, sort: 1, serviceCount: 0, children: [] },
    ]
    expect(resolveCatalogSelection(tree, 'c_empty', 'c_any')).toEqual({
      level1Id: 'c_empty',
      level2Id: '',
    })
  })
})

describe('右栏可见分组（resolveVisibleGroups）', () => {
  const items = [
    card({ id: 'a', categoryId: 'c_hydrate', categoryName: '补水保湿' }),
    card({ id: 'b', categoryId: 'c_repair', categoryName: '清洁修护' }),
    card({ id: 'c', categoryId: 'c_hydrate', categoryName: '补水保湿' }),
  ]

  it('搜索态跨分类按二级分组（保持输入顺序）', () => {
    const groups = resolveVisibleGroups(categories(), items, true, 'c_hydrate')
    expect(groups.map((g) => [g.categoryName, g.items.map((i) => i.id)])).toEqual([
      ['补水保湿', ['a', 'c']],
      ['清洁修护', ['b']],
    ])
  })

  it('非搜索态返回当前选中二级一组，并带上二级名称', () => {
    const groups = resolveVisibleGroups(categories(), items, false, 'c_repair')
    expect(groups).toHaveLength(1)
    expect(groups[0].categoryName).toBe('清洁修护')
    expect(groups[0].items.map((i) => i.id)).toEqual(['b'])
  })

  it('非搜索态无选中二级 → 空数组', () => {
    expect(resolveVisibleGroups(categories(), items, false, '')).toEqual([])
  })

  it('非搜索态该二级无卡片 → 空数组', () => {
    expect(resolveVisibleGroups(categories(), items, false, 'c_relax')).toEqual([])
  })

  it('二级名称缺失时回落「服务项目」', () => {
    const groups = resolveVisibleGroups(categories(), items, false, 'c_unknown')
    expect(groups).toEqual([])
    const orphan = [card({ id: 'x', categoryId: 'c_unknown' })]
    expect(resolveVisibleGroups(categories(), orphan, false, 'c_unknown')[0].categoryName).toBe(
      '服务项目',
    )
  })
})
