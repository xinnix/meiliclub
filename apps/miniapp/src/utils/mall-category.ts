import type { MallProduct, MallProductCategory } from '@/api/mall'

export interface MallCategoryGroup {
  /** 分类切换 key：新分类用 categoryId，历史文本兜底用 legacy:<name> */
  key: string
  name: string
  items: MallProduct[]
}

/**
 * 商城分类栏分组：
 * - 优先按后端公开分类列表（已按 sort 排序）分组，商品按 categoryId 过滤；无上架商品的分类不展示；
 * - 未绑定 categoryId / 分类已下线的商品按旧 category 文本（空值归「其他」）兜底追加，避免只能从「全部」看到；
 * - 后端分类接口不可用/异常（remoteCategories=null）时完全回退旧逻辑：按 category 文本去重聚合。
 */
export function buildMallCategoryGroups(
  products: MallProduct[],
  remoteCategories: MallProductCategory[] | null | undefined,
): MallCategoryGroup[] {
  if (remoteCategories && remoteCategories.length > 0) {
    const groups: MallCategoryGroup[] = []
    const groupedIds = new Set<string>()
    for (const category of remoteCategories) {
      const items = products.filter((product) => product.categoryId === category.id)
      if (items.length === 0) continue
      for (const item of items) groupedIds.add(item.id)
      groups.push({ key: category.id, name: category.name, items })
    }

    const byName = new Map(groups.map((group) => [group.name, group]))
    const leftoverIndex = new Map<string, MallCategoryGroup>()
    for (const product of products) {
      if (groupedIds.has(product.id)) continue
      const name = product.category?.trim() || '其他'
      const sameNameGroup = byName.get(name)
      if (sameNameGroup) {
        sameNameGroup.items.push(product)
        continue
      }
      let group = leftoverIndex.get(name)
      if (!group) {
        group = { key: `legacy:${name}`, name, items: [] }
        leftoverIndex.set(name, group)
        groups.push(group)
      }
      group.items.push(product)
    }
    return groups
  }

  // 旧逻辑兜底：按商品 sort 顺序聚合 category 自由文本
  const groups: MallCategoryGroup[] = []
  const index = new Map<string, MallCategoryGroup>()
  for (const product of products) {
    const name = product.category?.trim() || '其他'
    let group = index.get(name)
    if (!group) {
      group = { key: name, name, items: [] }
      index.set(name, group)
      groups.push(group)
    }
    group.items.push(product)
  }
  return groups
}
