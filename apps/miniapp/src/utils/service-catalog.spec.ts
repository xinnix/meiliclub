import type { ServiceCard } from '@/api/service'
import { describe, expect, it } from 'vitest'
import {
  filterCardsByCategory,
  formatDistanceKm,
  formatDistanceLine,
  formatPriceFen,
  groupCardsByCategory,
  hasOriginalPrice,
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
