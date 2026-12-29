import { describe, expect, it } from 'vitest'
import { buildMallCategoryGroups } from './mall-category'

function p(id: string, category?: string | null, categoryId?: string | null) {
  return { id, name: `商品${id}`, category, categoryId } as any
}

describe('buildMallCategoryGroups', () => {
  it('优先按公开分类顺序分组、按 categoryId 过滤，无商品的分类不展示', () => {
    const products = [p('p1', '精华', 'c1'), p('p2', '面霜', 'c2'), p('p3', '精华', 'c1')]
    const remote = [
      { id: 'c1', name: '护肤精华', sort: 1 },
      { id: 'c3', name: '空分类', sort: 2 },
    ]
    const groups = buildMallCategoryGroups(products, remote)
    expect(groups).toEqual([
      {
        key: 'c1',
        name: '护肤精华',
        items: [expect.objectContaining({ id: 'p1' }), expect.objectContaining({ id: 'p3' })],
      },
      {
        key: 'legacy:面霜',
        name: '面霜',
        items: [expect.objectContaining({ id: 'p2' })],
      },
    ])
  })

  it('未绑定 categoryId 的商品按旧文本兜底，与同名公开分类合并；文本为空归「其他」', () => {
    const products = [
      p('p1', '精华', 'c1'),
      p('p2', '精华', null),
      p('p3', null, null),
      p('p4', '   ', null),
    ]
    const groups = buildMallCategoryGroups(products, [{ id: 'c1', name: '精华', sort: 0 }])
    expect(groups[0].name).toBe('精华')
    expect(groups[0].items.map((x) => x.id)).toEqual(['p1', 'p2'])
    expect(groups[1]).toMatchObject({ key: 'legacy:其他', name: '其他' })
    expect(groups[1].items.map((x) => x.id)).toEqual(['p3', 'p4'])
  })

  it('分类接口不可用（null/undefined）或空列表时完全回退旧文本聚合', () => {
    const products = [p('p1', '精华', 'c1'), p('p2', '精华', 'c1'), p('p3', '面霜', 'c2')]
    for (const remote of [null, undefined, []]) {
      const groups = buildMallCategoryGroups(products, remote as any)
      expect(groups.map((g) => g.key)).toEqual(['精华', '面霜'])
      expect(groups[0].items).toHaveLength(2)
    }
  })

  it('仅展示分类（displayOnly）与普通分类一样按后端 sort 展示并可浏览商品', () => {
    const products = [
      { ...p('p1', '精华', 'c1'), displayOnly: false },
      { ...p('p2', '门店产品', 'c-store'), displayOnly: true },
    ]
    const remote = [
      { id: 'c1', name: '精华', sort: 1, displayOnly: false },
      { id: 'c-store', name: '门店产品', sort: 10, displayOnly: true },
    ]
    const groups = buildMallCategoryGroups(products, remote as any)
    expect(groups.map((g) => g.name)).toEqual(['精华', '门店产品'])
    expect(groups[1].items).toEqual([expect.objectContaining({ id: 'p2', displayOnly: true })])
  })
})
